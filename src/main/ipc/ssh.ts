import { ipcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'
import { Client, ClientChannel } from 'ssh2'
import { randomUUID } from 'node:crypto'
import { ConnectionError, OwnershipError, ValidationError, toMessage } from './errors'
import { validateHost, validatePort } from './security'
import { verifiedHandshake } from './hostKeys'
import { answerPromptsWith } from './kbdAuth'
import {
  SSH_CONNECT_DEFAULTS,
  sshConnectOptions,
  describeConnectFailure,
  defaultAuthMethods,
  agentForwardOptions,
  localAgent,
  ManagedSshConnection,
} from './sshClients'
import { openJumpThroughShared, openOnSharedConnection, validateSshSessionId } from './sshPool'
import { getSessionById } from './sessions'
import { logShellOutput, trackShell, untrackShell, type ShellLogInfo } from './sessionLog'
import { METRICS_COMMAND, parseMetricsOutput, RemoteMetrics, CpuStatSample } from './metrics'

export { SSH_CONNECT_DEFAULTS, sshConnectOptions, parseKeepaliveIntervalMs } from './sshClients'

interface ActiveStream {
  client: Client
  stream: ClientChannel
  sender: WebContents
  // Lets go of the connection: ends a dedicated one (and its jump host), or
  // releases this shell's hold on a saved host's shared connection.
  release: () => void
}

interface SshConnectConfig {
  host: string
  port: number
  username: string
  password?: string
  privateKey?: string
  jumpHostId?: string
  agentForward?: boolean
}

interface MetricsTimers {
  initial: NodeJS.Timeout | null
  interval: NodeJS.Timeout | null
  inFlight: boolean
}

const streams = new Map<string, ActiveStream>()
const metricsTimers = new Map<string, MetricsTimers>()
const prevCpuStats = new Map<string, CpuStatSample>()
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_SSH_DATA_BYTES = 64 * 1024
const MAX_USERNAME_LENGTH = 128
const MAX_KEY_BYTES = 64 * 1024
const MAX_PASSWORD_BYTES = 1024

function validateStreamId(streamId: unknown): string {
  if (typeof streamId !== 'string' || !UUID_RE.test(streamId)) {
    throw new ValidationError('Invalid SSH stream id')
  }
  return streamId
}

function validateSshData(data: unknown): string {
  if (typeof data !== 'string') throw new ValidationError('Invalid SSH data')
  if (Buffer.byteLength(data, 'utf8') > MAX_SSH_DATA_BYTES) {
    throw new ValidationError('SSH data payload is too large')
  }
  return data
}

function validateDimension(value: unknown, name: string): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 1000) {
    throw new ValidationError(`Invalid terminal ${name}`)
  }
  return value as number
}

/**
 * A saved connection is named by id and connects with credentials main holds,
 * sharing the host's connection; anything else (quick connect, testing an
 * unsaved form) passes its own settings and gets a connection of its own.
 */
function validateConnectRequest(config: unknown): { sessionId: string } | SshConnectConfig {
  if (!config || typeof config !== 'object') throw new ValidationError('Invalid SSH config')
  const candidate = config as Record<string, unknown>
  if (candidate.sessionId !== undefined) return { sessionId: validateSshSessionId(candidate.sessionId) }

  const host = validateHost(candidate.host, 'SSH host')
  const port = validatePort(candidate.port, 'SSH port')

  if (typeof candidate.username !== 'string' || candidate.username.trim().length === 0 || candidate.username.length > MAX_USERNAME_LENGTH) {
    throw new ValidationError('Invalid SSH username')
  }
  if (candidate.password !== undefined && typeof candidate.password !== 'string') {
    throw new ValidationError('Invalid SSH password')
  }
  if (typeof candidate.password === 'string' && Buffer.byteLength(candidate.password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new ValidationError('SSH password too large')
  }
  if (candidate.privateKey !== undefined && typeof candidate.privateKey !== 'string') {
    throw new ValidationError('Invalid SSH private key')
  }
  if (typeof candidate.privateKey === 'string' && Buffer.byteLength(candidate.privateKey, 'utf8') > MAX_KEY_BYTES) {
    throw new ValidationError('SSH private key too large')
  }
  if (candidate.jumpHostId !== undefined && (typeof candidate.jumpHostId !== 'string' || candidate.jumpHostId.length > 128)) {
    throw new ValidationError('Invalid jump host id')
  }
  if (candidate.agentForward !== undefined && typeof candidate.agentForward !== 'boolean') {
    throw new ValidationError('Invalid agent forwarding flag')
  }

  return {
    host,
    port,
    username: candidate.username,
    password: candidate.password as string | undefined,
    privateKey: candidate.privateKey as string | undefined,
    jumpHostId: candidate.jumpHostId as string | undefined,
    agentForward: candidate.agentForward as boolean | undefined,
  }
}

function sendData(streamId: string, data: string): void {
  const entry = streams.get(streamId)
  if (!entry || entry.sender.isDestroyed()) return
  entry.sender.send('ssh:data', streamId, data)
}

function sendClosed(streamId: string): void {
  const entry = streams.get(streamId)
  if (!entry || entry.sender.isDestroyed()) return
  entry.sender.send('ssh:closed', streamId)
}

function sendMetrics(streamId: string, payload: RemoteMetrics): void {
  const entry = streams.get(streamId)
  if (!entry || entry.sender.isDestroyed()) return
  entry.sender.send('ssh:metrics', streamId, payload)
}

function getOwnedStream(event: IpcMainEvent | IpcMainInvokeEvent, streamId: string): ActiveStream | undefined {
  const entry = streams.get(streamId)
  if (!entry) return undefined
  if (entry.sender.id !== event.sender.id) {
    throw new OwnershipError('SSH stream')
  }
  return entry
}

export function getOwnedSshClient(event: IpcMainEvent | IpcMainInvokeEvent, rawStreamId: unknown): Client | undefined {
  const streamId = validateStreamId(rawStreamId)
  return getOwnedStream(event, streamId)?.client
}

function stopMetrics(streamId: string): void {
  const t = metricsTimers.get(streamId)
  if (t) {
    if (t.initial) clearTimeout(t.initial)
    if (t.interval) clearInterval(t.interval)
  }
  metricsTimers.delete(streamId)
  prevCpuStats.delete(streamId)
}

function fetchAndEmit(streamId: string): void {
  const live = streams.get(streamId)
  if (!live) { stopMetrics(streamId); return }
  const timers = metricsTimers.get(streamId)
  if (!timers || timers.inFlight) return
  timers.inFlight = true

  live.client.exec(METRICS_COMMAND, (err, s) => {
    if (err) { timers.inFlight = false; return }
    let out = ''
    s.on('data', (d: Buffer) => { out += d.toString() })
    // stderr is intentionally drained to keep the channel from buffering;
    // remote `cat`/`grep` may report 'no such file' on non-Linux hosts.
    s.stderr.on('data', () => {})
    s.on('close', () => {
      const t = metricsTimers.get(streamId)
      if (t) t.inFlight = false
      try {
        const { metrics, cpuStat } = parseMetricsOutput(out, prevCpuStats.get(streamId))
        if (cpuStat) prevCpuStats.set(streamId, cpuStat)
        sendMetrics(streamId, metrics)
      } catch (parseErr) {
        // Best-effort metrics: malformed remote output (non-Linux, BSD, etc.)
        // must not crash or stop the shell stream.
        console.error(`[ssh] metrics parse ${streamId}: ${toMessage(parseErr)}`)
      }
    })
    s.on('error', (e: unknown) => {
      const t = metricsTimers.get(streamId)
      if (t) t.inFlight = false
      console.error(`[ssh] metrics exec ${streamId}: ${toMessage(e)}`)
    })
  })
}

function disposeStream(streamId: string): void {
  stopMetrics(streamId)
  const entry = streams.get(streamId)
  if (!entry) return
  streams.delete(streamId)
  try { entry.stream.end() } catch (err) { console.error(`[ssh] end stream ${streamId}: ${toMessage(err)}`) }
  entry.release()
}

export function disposeSshStreamsForSender(senderId: number): void {
  for (const [id, entry] of streams) {
    if (entry.sender.id === senderId) disposeStream(id)
  }
}

function requestShell(client: Client): Promise<ClientChannel> {
  return new Promise((resolve, reject) => {
    client.shell({ term: 'xterm-256color' }, (err, stream) => {
      if (err) reject(new ConnectionError(toMessage(err), { cause: err }))
      else resolve(stream)
    })
  })
}

// Wires an open shell's events through to the renderer. `release` is called
// exactly once, when the shell or its client closes or it is disposed.
function attachShell(client: Client, stream: ClientChannel, sender: WebContents, release: () => void, log: ShellLogInfo): string {
  const streamId = randomUUID()
  // The client closing ends the shell too; listen for both so the renderer
  // always hears about it, and stop listening to a shared client once this
  // shell is gone.
  const onClosed = () => {
    stopMetrics(streamId)
    sendClosed(streamId)
    if (streams.get(streamId)?.stream !== stream) return
    streams.delete(streamId)
    letGo()
  }
  const letGo = () => {
    client.off('close', onClosed)
    void untrackShell(streamId)
    release()
  }
  streams.set(streamId, { client, stream, sender, release: letGo })
  trackShell(streamId, sender, log)

  // Only the server's output is logged, never what the user sends.
  const onOutput = (data: Buffer) => {
    const text = data.toString('utf8')
    sendData(streamId, text)
    logShellOutput(streamId, text)
  }
  stream.on('data', onOutput)
  stream.stderr.on('data', onOutput)
  stream.on('close', onClosed)
  client.on('close', onClosed)
  return streamId
}

async function connectSharedShell(sessionId: string, sender: WebContents): Promise<string> {
  const { lease, channel } = await openOnSharedConnection(sessionId, requestShell)
  const session = getSessionById(sessionId)
  const label = session?.label || session?.host || sessionId
  return attachShell(lease.client, channel, sender, lease.dispose, { label, sessionId })
}

async function connectDedicatedShell(config: SshConnectConfig, sender: WebContents): Promise<string> {
  // Jump-host credentials are resolved in main from the saved session —
  // the renderer only ever names the bastion, never holds its secrets.
  let upstream: ManagedSshConnection | undefined
  let sock: ClientChannel | undefined
  if (config.jumpHostId) {
    ;({ upstream, sock } = await openJumpThroughShared(config.jumpHostId, config.host, config.port))
  }

  const client = new Client()
  let released = false
  const release = () => {
    if (released) return
    released = true
    try { client.end() } catch (e) { console.error(`[ssh] end client: ${toMessage(e)}`) }
    upstream?.dispose()
  }

  // The executor can also throw (defaultAuthMethods refuses while locked).
  await new Promise<void>((resolve, reject) => {
    let ready = false
    client.on('keyboard-interactive', answerPromptsWith(client, config, (err) => {
      reject(err)
      client.end()
    }))
    client.on('ready', () => {
      ready = true
      client.setNoDelay(true)
      resolve()
    })
    client.on('error', (err) => {
      if (!ready) {
        reject(describeConnectFailure(err))
        return
      }
      // Already-connected clients can also emit 'error'; ending the client
      // closes the shell, which reports the close to the renderer.
      release()
    })
    client.on('close', () => {
      if (!ready) reject(new ConnectionError('Connection closed before login finished'))
      release()
    })

    client.connect({
      host: config.host,
      port: config.port,
      username: config.username,
      password: config.password,
      privateKey: config.privateKey,
      sock,
      agent: localAgent(),
      ...agentForwardOptions(config.agentForward),
      tryKeyboard: true,
      authHandler: config.password || config.privateKey ? undefined : defaultAuthMethods(config.username, client),
      ...sshConnectOptions(),
      ...verifiedHandshake(client, config.host, config.port),
      algorithms: { ...SSH_CONNECT_DEFAULTS.algorithms },
    })
  }).catch((err: unknown) => {
    release()
    throw err
  })
  const stream = await requestShell(client).catch((err: unknown) => {
    release()
    throw err
  })
  return attachShell(client, stream, sender, release, { label: `${config.username}@${config.host}` })
}

export function registerSshHandlers(): void {
  ipcMain.handle('ssh:connect', async (event: IpcMainInvokeEvent, rawConfig: unknown) => {
    const request = validateConnectRequest(rawConfig)
    return 'sessionId' in request
      ? connectSharedShell(request.sessionId, event.sender)
      : connectDedicatedShell(request, event.sender)
  })

  ipcMain.on('ssh:data', (event: IpcMainEvent, rawStreamId: unknown, rawData: unknown) => {
    let entry: ActiveStream | undefined
    let data: string
    try {
      const streamId = validateStreamId(rawStreamId)
      data = validateSshData(rawData)
      entry = getOwnedStream(event, streamId)
    } catch (err) {
      if (err instanceof ValidationError || err instanceof OwnershipError) return
      throw err
    }
    entry?.stream.write(data)
  })

  ipcMain.on('ssh:resize', (event: IpcMainEvent, rawStreamId: unknown, rawCols: unknown, rawRows: unknown) => {
    let entry: ActiveStream | undefined
    let cols: number
    let rows: number
    try {
      const streamId = validateStreamId(rawStreamId)
      cols = validateDimension(rawCols, 'columns')
      rows = validateDimension(rawRows, 'rows')
      entry = getOwnedStream(event, streamId)
    } catch (err) {
      if (err instanceof ValidationError || err instanceof OwnershipError) return
      throw err
    }
    if (entry && 'setWindow' in entry.stream && typeof (entry.stream as { setWindow?: unknown }).setWindow === 'function') {
      ;(entry.stream as { setWindow: (rows: number, cols: number, height: number, width: number) => void })
        .setWindow(rows, cols, 0, 0)
    }
  })

  ipcMain.handle('ssh:disconnect', (event: IpcMainInvokeEvent, rawStreamId: unknown) => {
    const streamId = validateStreamId(rawStreamId)
    const entry = getOwnedStream(event, streamId)
    if (!entry) return
    disposeStream(streamId)
  })

  // ── Metrics ────────────────────────────────────────────────────────────────

  ipcMain.handle('ssh:metrics-start', (event: IpcMainInvokeEvent, rawStreamId: unknown) => {
    const streamId = validateStreamId(rawStreamId)
    const entry = getOwnedStream(event, streamId)
    if (!entry) return

    stopMetrics(streamId)
    const timers: MetricsTimers = { initial: null, interval: null, inFlight: false }
    metricsTimers.set(streamId, timers)

    fetchAndEmit(streamId)
    timers.initial = setTimeout(() => fetchAndEmit(streamId), 2000)
    timers.interval = setInterval(() => fetchAndEmit(streamId), 5000)
  })

  ipcMain.on('ssh:metrics-stop', (event: IpcMainEvent, rawStreamId: unknown) => {
    try {
      const streamId = validateStreamId(rawStreamId)
      if (getOwnedStream(event, streamId)) stopMetrics(streamId)
    } catch (err) {
      if (err instanceof ValidationError || err instanceof OwnershipError) return
      throw err
    }
  })
}
