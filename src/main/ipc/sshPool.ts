import type { Client, ClientChannel } from 'ssh2'
import { connectSessionClient, openJumpSocket, ManagedSshConnection } from './sshClients'
import { getSessionById } from './sessions'
import { isUnlocked } from './keychain'
import { AuthError, AuthRejectedError, ConnectionError, NotFoundError, ValidationError, toMessage } from './errors'

// One authenticated connection per saved host, shared by everything that
// talks to it (terminals, metrics, Docker, SFTP, the runner, jump hosts).
// Servers running fail2ban or similar count every login and every failed one
// per source IP, and agents that confirm each signature (Touch ID, hardware
// keys) prompt on every login, so opening a fresh connection per feature, or
// retrying a failing one, gets users banned and nagged. Nothing here ever
// reconnects on its own: a new connection is only made when a caller asks,
// and not before the backoff from the last failure has passed.

/** How long an unused connection stays open, so a quick re-open doesn't log in again. */
export const IDLE_LINGER_MS = 60_000
export const RETRY_BASE_MS = 2_000
export const RETRY_CAP_MS = 60_000
/**
 * A rejected login waits this long before the next attempt (unless the saved
 * connection is edited): retrying wrong credentials is exactly what ban
 * rules count.
 */
export const AUTH_RETRY_HOLD_MS = 5 * 60_000
/** A connection that drops sooner than this after logging in counts as a failed attempt. */
export const STABLE_CONNECTION_MS = 30_000
/**
 * Servers cap channels per connection (OpenSSH MaxSessions, 10 by default),
 * and many tabs plus SFTP, metrics and Docker can exceed it. A refused channel
 * moves to another shared connection to the same host, up to this many.
 */
export const MAX_CONNECTIONS_PER_HOST = 4

const SSH_SESSION_TYPES = new Set(['ssh', 'sftp'])
const MAX_SESSION_ID_LENGTH = 128

/** Validates a renderer-supplied id naming a saved connection that speaks SSH. */
export function validateSshSessionId(rawId: unknown): string {
  if (typeof rawId !== 'string' || rawId.length === 0 || rawId.length > MAX_SESSION_ID_LENGTH) {
    throw new ValidationError('Invalid connection id')
  }
  const session = getSessionById(rawId)
  if (!session) throw new NotFoundError(`Connection ${rawId}`)
  if (!SSH_SESSION_TYPES.has(session.type ?? 'ssh')) {
    throw new ValidationError(`${session.label || session.host} is not an SSH connection`)
  }
  return rawId
}

interface SharedEntry {
  /** sessionId plus which of the host's connections this is. */
  key: string
  sessionId: string
  conn: ManagedSshConnection | null
  connecting: Promise<ManagedSshConnection> | null
  refs: number
  idleTimer: NodeJS.Timeout | null
  readyAt: number
  /** Replaced (settings changed): serves its current users, then closes. */
  detached: boolean
  /** Closed on purpose, so the close isn't counted as a drop. */
  closing: boolean
}

interface FailureState {
  attempts: number
  retryAt: number
  error: Error
}

const entries = new Map<string, SharedEntry>()
const entryKey = (sessionId: string, index: number) => `${sessionId}#${index}`
const failures = new Map<string, FailureState>()

function retryDelayMs(attempts: number, error: Error): number {
  if (error instanceof AuthRejectedError) return AUTH_RETRY_HOLD_MS
  return Math.min(RETRY_BASE_MS * 2 ** (attempts - 1), RETRY_CAP_MS)
}

// Only failures the server saw count: a locked app, a missing key file, a bad
// saved setting or a login prompt the user cancelled (AuthCancelledError, no
// answer sent) should not delay the next try. A wrong 2FA code is rejected by
// the server, arrives as AuthRejectedError and holds like a wrong password.
function countsAsAttempt(err: unknown): err is Error {
  return err instanceof ConnectionError || err instanceof AuthRejectedError
}

function recordFailure(sessionId: string, err: unknown): void {
  if (!countsAsAttempt(err)) return
  const attempts = (failures.get(sessionId)?.attempts ?? 0) + 1
  failures.set(sessionId, { attempts, retryAt: Date.now() + retryDelayMs(attempts, err), error: err })
}

function throwIfBackingOff(sessionId: string): void {
  const failure = failures.get(sessionId)
  if (!failure) return
  const waitMs = failure.retryAt - Date.now()
  if (waitMs <= 0) return
  const waitS = Math.ceil(waitMs / 1000)
  if (failure.error instanceof AuthRejectedError) {
    throw new AuthError(`${failure.error.message}. Not retrying for ${waitS}s so the server doesn't block you; edit the connection to try again sooner`)
  }
  throw new ConnectionError(`${failure.error.message} (retrying is paused for ${waitS}s)`)
}

function clearIdleTimer(entry: SharedEntry): void {
  if (entry.idleTimer) clearTimeout(entry.idleTimer)
  entry.idleTimer = null
}

function closeEntry(entry: SharedEntry): void {
  clearIdleTimer(entry)
  entry.closing = true
  if (entries.get(entry.key) === entry) entries.delete(entry.key)
  entry.conn?.dispose()
}

function onClosed(entry: SharedEntry): void {
  clearIdleTimer(entry)
  if (entries.get(entry.key) === entry) entries.delete(entry.key)
  if (entry.closing) return
  if (Date.now() - entry.readyAt < STABLE_CONNECTION_MS) {
    recordFailure(entry.sessionId, new ConnectionError('The connection dropped right after logging in'))
  } else {
    failures.delete(entry.sessionId)
  }
}

function releaseRef(entry: SharedEntry): void {
  entry.refs--
  if (entry.refs > 0 || !entry.conn) return
  if (entry.detached) {
    closeEntry(entry)
    return
  }
  clearIdleTimer(entry)
  entry.idleTimer = setTimeout(() => {
    if (entry.refs === 0) closeEntry(entry)
  }, IDLE_LINGER_MS)
}

async function connectShared(entry: SharedEntry): Promise<ManagedSshConnection> {
  try {
    const conn = await connectSessionClient(entry.sessionId, openJumpThroughShared)
    entry.conn = conn
    entry.connecting = null
    entry.readyAt = Date.now()
    conn.client.on('close', () => onClosed(entry))
    return conn
  } catch (err) {
    if (entries.get(entry.key) === entry) entries.delete(entry.key)
    recordFailure(entry.sessionId, err)
    throw err
  }
}

/**
 * A lease on the shared connection to a saved session, connecting (and
 * logging in) only if no connection is open or opening. dispose() releases
 * the lease, not the connection; listeners added to `client` must be removed
 * by the caller when it lets go. Prefer openOnSharedConnection, which also
 * copes with a full connection.
 */
export function acquireSessionClient(sessionId: string): Promise<ManagedSshConnection> {
  return acquireAt(sessionId, 0)
}

async function acquireAt(sessionId: string, index: number): Promise<ManagedSshConnection> {
  // A fresh login needs credentials, which the lock already guards; joining
  // an open connection doesn't, so check here to keep a locked app from
  // reaching hosts it has connections to.
  if (!isUnlocked()) throw new AuthError('App is locked — unlock noxed to connect')
  const key = entryKey(sessionId, index)
  let entry = entries.get(key)
  if (!entry) {
    throwIfBackingOff(sessionId)
    entry = { key, sessionId, conn: null, connecting: null, refs: 0, idleTimer: null, readyAt: 0, detached: false, closing: false }
    entries.set(key, entry)
    entry.connecting = connectShared(entry)
  }
  const current = entry
  current.refs++
  clearIdleTimer(current)

  let conn: ManagedSshConnection
  try {
    conn = current.conn ?? await (current.connecting as Promise<ManagedSshConnection>)
  } catch (err) {
    current.refs--
    throw err
  }

  let released = false
  return {
    client: conn.client,
    dispose: () => {
      if (released) return
      released = true
      releaseRef(current)
    },
  }
}

/** True for ssh2's refusal to open a channel because the connection has no room (or the server won't say why). */
export function isChannelRefused(err: unknown): boolean {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    const reason = (e as { reason?: unknown }).reason
    // RFC 4254: 1 administratively prohibited (OpenSSH at MaxSessions), 4 resource shortage
    if (reason === 1 || reason === 4) return true
    if (/channel open failure/i.test(e.message) && /open failed|administratively prohibited/i.test(e.message)) return true
  }
  return false
}

/**
 * Opens a channel (shell, exec, SFTP, forward) with `open` on the session's
 * shared connection. If the server refuses the channel because that
 * connection is full, it tries the host's next shared connection, logging in
 * once more only when that one isn't open yet. The returned lease belongs to
 * the connection the channel lives on.
 */
export async function openOnSharedConnection<T>(sessionId: string, open: (client: Client) => Promise<T>): Promise<{ lease: ManagedSshConnection; channel: T }> {
  for (let index = 0; ; index++) {
    const lease = await acquireAt(sessionId, index)
    try {
      return { lease, channel: await open(lease.client) }
    } catch (err) {
      lease.dispose()
      if (!isChannelRefused(err) || index + 1 >= MAX_CONNECTIONS_PER_HOST) throw err
    }
  }
}

/** Reaches `destHost:destPort` through a jump host's shared connection. */
export async function openJumpThroughShared(jumpHostId: string, destHost: string, destPort: number): Promise<{ upstream: ManagedSshConnection; sock: ClientChannel }> {
  const { lease, channel } = await openOnSharedConnection(jumpHostId, (client) => openJumpSocket(client, destHost, destPort))
  return { upstream: lease, sock: channel }
}

/**
 * Forgets a session's failed attempts and stops handing out its connections,
 * because its settings or credentials changed. Users of the old connection
 * keep it until they let go.
 */
export function resetSharedConnection(sessionId: string): void {
  failures.delete(sessionId)
  for (const entry of [...entries.values()]) {
    if (entry.sessionId !== sessionId) continue
    entries.delete(entry.key)
    entry.detached = true
    if (entry.refs === 0 && entry.conn) closeEntry(entry)
  }
}

export function disposeSharedConnections(): void {
  for (const entry of [...entries.values()]) {
    try {
      closeEntry(entry)
    } catch (err) {
      // One connection failing to close must not strand the rest on shutdown
      console.error(`[ssh] close shared connection ${entry.sessionId}: ${toMessage(err)}`)
    }
  }
  entries.clear()
  failures.clear()
}
