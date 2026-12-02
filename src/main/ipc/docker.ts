import { ipcMain, IpcMainInvokeEvent, WebContents } from 'electron'
import type { Client, ClientChannel } from 'ssh2'
import { randomUUID } from 'node:crypto'
import { execCapture, ManagedSshConnection } from './sshClients'
import { acquireSessionClient, isChannelRefused, openOnSharedConnection, validateSshSessionId } from './sshPool'
import { ConnectionError, NotFoundError, OwnershipError, ValidationError, toMessage } from './errors'

// Docker support works over the host's shared SSH connection — no agent, no
// exposed daemon socket. Everything is the docker CLI with `--format json` output.

interface DockerSession {
  sessionId: string
  conn: ManagedSshConnection
  sender: WebContents
  onClientClose: () => void
}

interface LogStream {
  channel: ClientChannel
  senderId: number
  // Set when the stream had to open on another of the host's connections
  overflow?: ManagedSshConnection
}

const sessions = new Map<string, DockerSession>()
const logStreams = new Map<string, LogStream>()

const EXEC_TIMEOUT_MS = 20_000
const MAX_OUTPUT_BYTES = 5 * 1024 * 1024
const MAX_LOG_TAIL = 10_000

// Container ids, names, and image references. Strict on purpose: these are
// interpolated into a remote shell command line.
const CONTAINER_REF_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/

const CONTAINER_ACTIONS = new Set(['start', 'stop', 'restart', 'rm'] as const)
export type ContainerAction = 'start' | 'stop' | 'restart' | 'rm'

export function validateContainerRef(ref: unknown): string {
  if (typeof ref !== 'string' || !CONTAINER_REF_RE.test(ref)) {
    throw new ValidationError('Invalid container reference')
  }
  return ref
}

export function validateContainerAction(action: unknown): ContainerAction {
  if (typeof action !== 'string' || !CONTAINER_ACTIONS.has(action as ContainerAction)) {
    throw new ValidationError('Invalid container action')
  }
  return action as ContainerAction
}

/** Parses `--format '{{json .}}'` output: one JSON object per line, bad lines skipped. */
export function parseJsonLines(output: string): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = []
  for (const line of output.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      rows.push(JSON.parse(trimmed))
    } catch {
      // Partial line from a truncated buffer — skip it
    }
  }
  return rows
}

// Wires a `docker logs -f` channel to the renderer and returns the stream id.
function attachLogStream(sender: WebContents, stream: ClientChannel, overflow?: ManagedSshConnection): string {
  const logId = randomUUID()
  logStreams.set(logId, { channel: stream, senderId: sender.id, overflow })

  const send = (data: Buffer) => {
    if (!sender.isDestroyed()) sender.send('docker:logChunk', logId, data.toString('utf8'))
  }
  // 'error' is typically followed by 'close'; only the first terminal event
  // may notify, so an error message isn't clobbered by a null from 'close'.
  let settled = false
  const finish = (error: string | null) => {
    if (settled) return
    settled = true
    logStreams.delete(logId)
    overflow?.dispose()
    if (!sender.isDestroyed()) sender.send('docker:logEnd', logId, error)
  }
  stream.on('data', send)
  stream.stderr.on('data', send)
  stream.on('close', () => finish(null))
  stream.on('error', (e: unknown) => finish(toMessage(e)))
  return logId
}

function requireSession(event: IpcMainInvokeEvent, rawId: unknown): DockerSession {
  if (typeof rawId !== 'string') throw new ValidationError('Invalid Docker session id')
  const entry = sessions.get(rawId)
  if (!entry) throw new NotFoundError('Docker session')
  if (entry.sender.id !== event.sender.id) throw new OwnershipError('Docker session')
  return entry
}

/**
 * Opens a channel on the dashboard's connection, or, when that connection is
 * full, on another of the host's shared connections. `lease` is set only in
 * the second case and is the caller's to release.
 */
async function openChannel<T>(entry: DockerSession, open: (client: Client) => Promise<T>): Promise<{ channel: T; lease?: ManagedSshConnection }> {
  try {
    return { channel: await open(entry.conn.client) }
  } catch (err) {
    if (!isChannelRefused(err)) throw err
    return openOnSharedConnection(entry.sessionId, open)
  }
}

async function execCollect(entry: DockerSession, command: string): Promise<string> {
  const { channel: result, lease } = await openChannel(entry, (client) =>
    execCapture(client, command, { timeoutMs: EXEC_TIMEOUT_MS, maxBytes: MAX_OUTPUT_BYTES }))
  lease?.dispose()
  const { stdout, stderr, code } = result
  // Over-limit output is dropped; parseJsonLines skips the partial tail line.
  if (code === 0 || (code === null && stdout)) return stdout
  if (code === 127) throw new ConnectionError('Docker CLI not found on this host')
  throw new ConnectionError(stderr.trim() || `Command failed (exit ${code})`)
}

function disposeSession(id: string): void {
  const entry = sessions.get(id)
  if (!entry) return
  sessions.delete(id)
  for (const [logId, log] of logStreams) {
    if (log.senderId === entry.sender.id) stopLogStream(logId)
  }
  entry.conn.client.off('close', entry.onClientClose)
  entry.conn.dispose()
}

function stopLogStream(logId: string): void {
  const log = logStreams.get(logId)
  if (!log) return
  logStreams.delete(logId)
  try { log.channel.close() } catch (err) { console.error(`[docker] close log ${logId}: ${toMessage(err)}`) }
  log.overflow?.dispose()
}

export function disposeDockerSessionsForSender(senderId: number): void {
  for (const [id, entry] of sessions) {
    if (entry.sender.id === senderId) disposeSession(id)
  }
}

export function registerDockerHandlers(): void {
  ipcMain.handle('docker:connect', async (event, rawSessionId: unknown) => {
    const sessionId = validateSshSessionId(rawSessionId)
    const conn = await acquireSessionClient(sessionId)
    const id = randomUUID()
    const onClientClose = () => disposeSession(id)
    sessions.set(id, { sessionId, conn, sender: event.sender, onClientClose })
    conn.client.on('close', onClientClose)
    return id
  })

  ipcMain.handle('docker:disconnect', (event, rawId: unknown) => {
    requireSession(event, rawId)
    disposeSession(rawId as string)
  })

  ipcMain.handle('docker:containers', async (event, rawId: unknown) => {
    const entry = requireSession(event, rawId)
    const out = await execCollect(entry, "docker ps -a --no-trunc --format '{{json .}}'")
    return parseJsonLines(out)
  })

  ipcMain.handle('docker:stats', async (event, rawId: unknown) => {
    const entry = requireSession(event, rawId)
    const out = await execCollect(entry, "docker stats --no-stream --format '{{json .}}'")
    return parseJsonLines(out)
  })

  ipcMain.handle('docker:images', async (event, rawId: unknown) => {
    const entry = requireSession(event, rawId)
    const out = await execCollect(entry, "docker images --format '{{json .}}'")
    return parseJsonLines(out)
  })

  ipcMain.handle('docker:info', async (event, rawId: unknown) => {
    const entry = requireSession(event, rawId)
    const out = await execCollect(entry, "docker info --format '{{json .}}'")
    return parseJsonLines(out)[0] ?? null
  })

  ipcMain.handle('docker:action', async (event, rawId: unknown, rawContainer: unknown, rawAction: unknown) => {
    const entry = requireSession(event, rawId)
    const container = validateContainerRef(rawContainer)
    const action = validateContainerAction(rawAction)
    const force = action === 'rm' ? ' -f' : ''
    await execCollect(entry, `docker ${action}${force} ${container}`)
  })

  ipcMain.handle('docker:logsStart', async (event, rawId: unknown, rawContainer: unknown, rawTail: unknown) => {
    const entry = requireSession(event, rawId)
    const container = validateContainerRef(rawContainer)
    const tail = Number.isInteger(rawTail) && (rawTail as number) > 0
      ? Math.min(rawTail as number, MAX_LOG_TAIL)
      : 200

    const command = `docker logs --tail ${tail} -f ${container} 2>&1`
    const { channel, lease } = await openChannel(entry, (client) => new Promise<ClientChannel>((resolve, reject) => {
      client.exec(command, (err, stream) => {
        if (err) reject(new ConnectionError(toMessage(err), { cause: err }))
        else resolve(stream)
      })
    }))
    return attachLogStream(event.sender, channel, lease)
  })

  ipcMain.handle('docker:logsStop', (event, rawLogId: unknown) => {
    if (typeof rawLogId !== 'string') throw new ValidationError('Invalid log stream id')
    const log = logStreams.get(rawLogId)
    if (!log) return
    if (log.senderId !== event.sender.id) throw new OwnershipError('Docker log stream')
    stopLogStream(rawLogId)
  })
}
