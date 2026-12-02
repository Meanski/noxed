import { fromRecordOutputChoice, type RecordOutputChoice } from './recordOutputChoice'

export interface K8sContextEntry {
  name: string
  server: string
  source: string  // 'default' or a kubeconfig file path
}

export type ConnectionType = 'ssh' | 'sftp' | 'database' | 'kubernetes' | 'redis' | 'rdp'

export interface ConnectionFormState {
  label: string
  host: string
  port: string
  username: string
  authType: 'password' | 'key' | 'agent'
  password: string
  keyPath: string
  jumpHostId: string
  sshHostId: string
  group: string
  color: string
  tags: string
  pollingEnabled: boolean
  pollingIntervalSeconds: string
  connectOnStart: boolean
  agentForward: boolean
  recordOutput: RecordOutputChoice
  dbType: string
  filePath: string
  databaseName: string
  sslMode: string
  redisDb: string
  authSource: string
  mongoSrv: boolean
  showPassword: boolean
}

export const COLORS = ['#3B5CCC', '#8B5CF6', '#10B981', '#F59E0B', '#EC4899', '#EF4444']

export function validateDatabaseFields(form: Readonly<{ dbType: string; filePath: string; username: string; databaseName: string }>): string | null {
  if (form.dbType === 'sqlite') return form.filePath.trim() ? null : 'Choose a database file'
  // MongoDB may have no login, and picks a database after connecting.
  if (form.dbType === 'mongodb') return null
  if (!form.username.trim()) return 'Username is required'
  if (!form.databaseName.trim()) return 'Database name is required'
  return null
}

export function validateRedisDb(raw: string): string | null {
  const db = Number.parseInt(raw)
  return Number.isInteger(db) && db >= 0 && db <= 15 ? null : 'DB index must be 0–15'
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function parsedTags(form: Readonly<ConnectionFormState>): string[] {
  return form.tags ? form.tags.split(',').map((t: string) => t.trim()).filter(Boolean) : []
}

export function k8sSessionData(form: Readonly<ConnectionFormState>, context: K8sContextEntry): Record<string, unknown> {
  return {
    type: 'kubernetes',
    label: form.label.trim() || context.name,
    host: context.server || context.name,
    port: 0,
    username: '',
    authType: 'password',
    color: form.color,
    tags: parsedTags(form),
    contextName: context.name,
    kubeconfigPath: context.source !== 'default' ? context.source : undefined,
  }
}

interface SessionDataOptions {
  port: number
  includePassword: boolean
  sshHostId: string | undefined
}

export function sessionData(
  type: ConnectionType,
  form: Readonly<ConnectionFormState>,
  { port, includePassword, sshHostId }: SessionDataOptions,
): Record<string, unknown> {
  const isSqlite = type === 'database' && form.dbType === 'sqlite'
  const isMongo = type === 'database' && form.dbType === 'mongodb'
  const forSsh = <T,>(value: T) => (type === 'ssh' ? value : undefined)
  const forDb = <T,>(value: T) => (type === 'database' ? value : undefined)
  return {
    type,
    label: form.label.trim() || undefined,
    // A SQLite session shows its file name where others show a host.
    host: isSqlite ? fileName(form.filePath.trim()) : form.host.trim(),
    port: isSqlite ? 0 : port,
    filePath: isSqlite ? form.filePath.trim() : undefined,
    username: form.username.trim() || undefined,
    authType: form.authType,
    password: includePassword && form.authType === 'password' ? form.password : undefined,
    keyPath: form.authType === 'key' ? form.keyPath.trim() : undefined,
    jumpHostId: (type === 'ssh' || type === 'sftp') && form.jumpHostId ? form.jumpHostId : undefined,
    sshHostId,
    group: form.group || undefined,
    color: form.color,
    tags: parsedTags(form),
    pollingEnabled: forSsh(form.pollingEnabled),
    pollingIntervalSeconds: forSsh(Number.parseInt(form.pollingIntervalSeconds)),
    connectOnStart: forSsh(form.connectOnStart),
    agentForward: forSsh(form.agentForward),
    recordOutput: forSsh(fromRecordOutputChoice(form.recordOutput)),
    dbType: forDb(form.dbType),
    databaseName: forDb(form.databaseName),
    sslMode: forDb(form.sslMode),
    authSource: isMongo && form.authSource.trim() ? form.authSource.trim() : undefined,
    mongoSrv: isMongo ? form.mongoSrv : undefined,
    redisDb: type === 'redis' ? Number.parseInt(form.redisDb) : undefined,
  }
}
