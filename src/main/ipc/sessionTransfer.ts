import { ValidationError } from './errors'
import type { Session } from './sessions'

// Connection backup format: JSON with a version marker so future format
// changes stay readable. Credentials never leave the OS keychain, so an
// export contains connection settings only. Ids are local to one install, so
// a "connect through SSH host" reference travels as the position of that SSH
// connection in the file (sshHostIndex) and becomes an id again on import.

export const SESSION_EXPORT_FORMAT = 'noxed-connections'
export const SESSION_EXPORT_VERSION = 1

export type ImportedSession = Omit<Session, 'id' | 'createdAt' | 'hasPassword' | 'sshHostId'> & {
  /** Position, in the parsed list, of the SSH connection this one goes through. */
  sshHostIndex?: number
}

const CONNECTION_TYPES = new Set(['ssh', 'sftp', 'database', 'kubernetes', 'redis'])
const SSH_TYPES = new Set(['ssh', 'sftp'])
const MAX_IMPORT_BYTES = 5 * 1024 * 1024

export function serializeSessions(sessions: Session[]): string {
  const indexById = new Map(sessions.map((s, i) => [s.id, i]))
  const connections = sessions.map(({ id: _id, createdAt: _created, hasPassword: _hp, sshHostId, ...rest }) => {
    const sshHostIndex = sshHostId === undefined ? undefined : indexById.get(sshHostId)
    return sshHostIndex === undefined ? rest : { ...rest, sshHostIndex }
  })
  return JSON.stringify(
    {
      format: SESSION_EXPORT_FORMAT,
      version: SESSION_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      connections,
    },
    null,
    2
  )
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function applyOptionalFields(session: ImportedSession, r: Record<string, unknown>): void {
  session.keyPath = readString(r.keyPath)
  session.group = readString(r.group)
  session.color = readString(r.color)
  session.dbType = readString(r.dbType)
  session.databaseName = readString(r.databaseName)
  session.sslMode = readString(r.sslMode)
  session.filePath = readString(r.filePath)
  session.authSource = readString(r.authSource)
  session.kubeconfigPath = readString(r.kubeconfigPath)
  if (Array.isArray(r.tags)) session.tags = r.tags.filter((t): t is string => typeof t === 'string')
  if (typeof r.isFavorite === 'boolean') session.isFavorite = r.isFavorite
  if (typeof r.pollingEnabled === 'boolean') session.pollingEnabled = r.pollingEnabled
  if (typeof r.connectOnStart === 'boolean') session.connectOnStart = r.connectOnStart
  if (typeof r.agentForward === 'boolean') session.agentForward = r.agentForward
  if (typeof r.recordOutput === 'boolean') session.recordOutput = r.recordOutput
  if (typeof r.mongoSrv === 'boolean') session.mongoSrv = r.mongoSrv
  if (typeof r.pollingIntervalSeconds === 'number' && Number.isFinite(r.pollingIntervalSeconds)) {
    session.pollingIntervalSeconds = r.pollingIntervalSeconds
  }
  if (typeof r.redisDb === 'number' && Number.isInteger(r.redisDb)) session.redisDb = r.redisDb
}

function sanitizeConnection(raw: unknown): ImportedSession | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>

  const type = CONNECTION_TYPES.has(r.type as string) ? (r.type as ImportedSession['type']) : 'ssh'
  const host = readString(r.host)?.trim() ?? ''
  const contextName = readString(r.contextName)
  // Every connection needs an address, except Kubernetes which targets a context
  if (!host && !(type === 'kubernetes' && contextName)) return null

  const portRaw = Number(r.port)
  const port = Number.isInteger(portRaw) && portRaw >= 1 && portRaw <= 65535 ? portRaw : 22

  const session: ImportedSession = {
    label: typeof r.label === 'string' ? r.label : '',
    host,
    port,
    username: typeof r.username === 'string' ? r.username : '',
    authType: r.authType === 'key' || r.authType === 'agent' ? r.authType : 'password',
    type,
  }

  session.contextName = contextName
  applyOptionalFields(session, r)

  return session
}

export function parseSessionsExport(json: string): ImportedSession[] {
  if (json.length > MAX_IMPORT_BYTES) {
    throw new ValidationError('Import file is too large')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new ValidationError('Import file is not valid JSON')
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new ValidationError('Import file is not a noxed connections export')
  }
  const doc = parsed as Record<string, unknown>
  if (doc.format !== SESSION_EXPORT_FORMAT || !Array.isArray(doc.connections)) {
    throw new ValidationError('Import file is not a noxed connections export')
  }

  const raw: unknown[] = doc.connections
  const sanitized = raw.map(sanitizeConnection)
  // Dropped entries shift positions, so references are renumbered to match.
  const position: number[] = []
  let kept = 0
  for (const s of sanitized) position.push(s ? kept++ : -1)

  const result: ImportedSession[] = []
  sanitized.forEach((session, i) => {
    if (!session) return
    const ref = (raw[i] as Record<string, unknown>).sshHostIndex
    const target = typeof ref === 'number' && Number.isInteger(ref) && ref !== i ? sanitized[ref] : undefined
    if (target && SSH_TYPES.has(target.type ?? 'ssh')) session.sshHostIndex = position[ref as number]
    result.push(session)
  })
  return result
}

type DedupFields = Pick<Session, 'type' | 'host' | 'port' | 'username' | 'contextName'>

/**
 * Identity of a connection for skipping duplicates on import. `via` is the
 * key of the SSH host it goes through: localhost:5432 on two servers are two
 * different databases.
 */
export function connectionDedupKey(s: DedupFields, via?: string): string {
  const key = [s.type ?? 'ssh', s.host, s.port, s.username ?? '', s.contextName ?? ''].join('|')
  return via ? `${key}|via:${via}` : key
}

/**
 * Adds imported connections to the saved ones, skipping duplicates (of saved
 * connections or earlier ones in the file) and turning SSH host positions
 * back into ids, which may name a connection that was already saved.
 */
export function mergeImportedSessions<T extends Session>(
  existing: T[],
  incoming: ImportedSession[],
  newId: () => string,
  now: number,
): { sessions: Array<T | Session>; imported: number; skipped: number } {
  const byId = new Map(existing.map((s) => [s.id, s]))
  const idByKey = new Map<string, string>()
  for (const s of existing) {
    const host = s.sshHostId ? byId.get(s.sshHostId) : undefined
    idByKey.set(connectionDedupKey(s, host && connectionDedupKey(host)), s.id)
  }

  const idAt: string[] = []
  const added: Array<{ session: Session; sshHostIndex?: number }> = []
  incoming.forEach(({ sshHostIndex, ...conn }, i) => {
    const host = sshHostIndex === undefined ? undefined : incoming[sshHostIndex]
    const key = connectionDedupKey(conn, host && connectionDedupKey(host))
    const known = idByKey.get(key)
    if (known) {
      idAt[i] = known
      return
    }
    const session: Session = { ...conn, id: newId(), createdAt: now }
    idAt[i] = session.id
    idByKey.set(key, session.id)
    added.push({ session, sshHostIndex })
  })
  // A second pass, because a reference may point further down the file.
  for (const { session, sshHostIndex } of added) {
    if (sshHostIndex !== undefined) session.sshHostId = idAt[sshHostIndex]
  }

  return {
    sessions: [...existing, ...added.map((a) => a.session)],
    imported: added.length,
    skipped: incoming.length - added.length,
  }
}
