import { clipboard, ipcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { is } from '@electron-toolkit/utils'
import { NotFoundError, OwnershipError, ValidationError, ConnectionError, toMessage } from './errors'
import { verifyRdpCertificate } from './rdpCertificates'
import { connectGeometry, rememberDisplayControl } from './rdpDisplay'
import { MAX_CLIPBOARD_BYTES, MAX_DESKTOP, RdpStreamParser, type RdpCertificateQuestion } from './rdpStream'

// RDP via the FreeRDP sidecar (native/rdp-spike/rdp-sidecar). Same shape as
// localTerminal.ts spawning node-pty, but the payload is binary pixels instead
// of terminal text. The full wire protocol is documented in sidecar.c:
//
// - stdout, parsed by rdpStream.ts: screen updates and pointer shapes go to the
//   renderer; clipboard text and the certificate question are handled here.
// - stdin: the password line, then one command per line. The renderer's input
//   is validated below; "ct" clipboard text, "ak" frame acknowledgements and
//   "ca" certificate answers are only ever composed by this file.

interface RdpSession {
  proc: ChildProcessWithoutNullStreams
  sender: WebContents
  // How many times we've had to skip stray bytes — capped logging.
  strays: number
  // Frames the renderer was sent and has painted. It may only acknowledge what
  // it was sent, since each acknowledgement makes the sidecar send more.
  sentSeq: number
  ackedSeq: number
  // The text last exchanged with the session, either way, so a focus or paste
  // doesn't send the session its own copy back.
  lastClipboard: string | null
  // Set while a clipboard read is in flight (Electron's clipboard API is
  // async). Later stdin writes chain onto it so they keep IPC order: a paste
  // chord sent right after a sync must not overtake the text.
  stdinQueue: Promise<void> | null
  // Aborted when the session ends, which withdraws an open certificate prompt.
  ended: AbortController
}

const sessions = new Map<string, RdpSession>()

// The Display Control minimum; MAX_DESKTOP is what frames may be.
const MIN_DESKTOP = 200
const MIN_SCALE = 100
const MAX_SCALE = 500
// Cap how many stray-byte events we log per session so a chatty stream can't spam.
const MAX_STRAY_LOGS = 5

// The input commands the renderer may send (see sidecar.c): a verb and the range
// of each of its numbers. Anything else is dropped at the trust boundary
// rather than handed to the sidecar's line parser.
type Range = readonly [min: number, max: number]
const COORDINATE: Range = [0, MAX_DESKTOP]
const FLAG: Range = [0, 1]
const BUTTON: Range = [0, 4]
const DESKTOP: Range = [MIN_DESKTOP, MAX_DESKTOP]
const INPUT_COMMANDS: ReadonlyMap<string, readonly Range[]> = new Map([
  ['mv', [COORDINATE, COORDINATE]],
  ['md', [COORDINATE, COORDINATE, BUTTON]],
  ['mu', [COORDINATE, COORDINATE, BUTTON]],
  ['mw', [COORDINATE, COORDINATE, [-255, 255]]],
  ['kd', [[0, 255], FLAG]],
  ['ku', [[0, 255], FLAG]],
  ['uc', [FLAG, [0, 0xffff]]],
  ['ks', [[0, 7]]],
  ['rs', [DESKTOP, DESKTOP, [MIN_SCALE, MAX_SCALE]]],
])
const INPUT_LINE = /^[a-z]{2}(?: -?\d{1,5}){1,3}$/

export function isValidInputLine(line: unknown): line is string {
  if (typeof line !== 'string' || !INPUT_LINE.test(line)) return false
  const [verb, ...args] = line.split(' ')
  const ranges = INPUT_COMMANDS.get(verb)
  if (ranges?.length !== args.length) return false
  return ranges.every(([min, max], i) => Number(args[i]) >= min && Number(args[i]) <= max)
}

// Builds the "ct <len>\n<bytes>" stdin command for local clipboard text, or
// null when there is nothing to send or it is over the cap. Windows expects
// CRLF line ends in CF_UNICODETEXT; NULs would cut the text short remotely.
export function encodeClipboardCommand(text: string): Buffer | null {
  const bytes = Buffer.from(text.replaceAll('\0', '').replaceAll(/\r?\n/g, '\r\n'), 'utf8')
  if (bytes.length === 0 || bytes.length > MAX_CLIPBOARD_BYTES) return null
  return Buffer.concat([Buffer.from(`ct ${bytes.length}\n`, 'ascii'), bytes])
}

// Decodes session clipboard text for the local clipboard: strict UTF-8 (null
// if invalid) with CRLF turned into the platform's line end.
export function decodeRemoteClipboard(bytes: Buffer, platform: NodeJS.Platform): string | null {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null // not UTF-8: the sidecar always sends UTF-8, so this is corruption
  }
  return platform === 'win32' ? text : text.replaceAll('\r\n', '\n')
}

function sidecarPath(): string {
  // In dev, run the binary straight out of the native/rdp-spike folder. In a packaged app
  // it ships under Contents/Resources via electron-builder `extraResources`
  // (see electron-builder.yml). Windows uses a .exe suffix.
  const name = process.platform === 'win32' ? 'rdp-sidecar.exe' : 'rdp-sidecar'
  const devPath = join(process.cwd(), 'native', 'rdp-spike', name)
  const prodPath = join(process.resourcesPath ?? '', name)
  if (is.dev && existsSync(devPath)) return devPath
  return existsSync(prodPath) ? prodPath : devPath
}

function requireSession(event: IpcMainEvent | IpcMainInvokeEvent, rawId: unknown): RdpSession {
  if (typeof rawId !== 'string') throw new ValidationError('Invalid RDP session id')
  const entry = sessions.get(rawId)
  if (!entry) throw new NotFoundError('RDP session')
  if (entry.sender.id !== event.sender.id) throw new OwnershipError('RDP session')
  return entry
}

// For the fire-and-forget channels: an unknown or unowned session is dropped
// rather than thrown, since the renderer may be racing a close.
function findOwnedSession(event: IpcMainEvent, rawId: unknown): RdpSession | null {
  try {
    return requireSession(event, rawId)
  } catch {
    return null // see above: nothing to report back on a .on channel
  }
}

function writeStdinNow(entry: RdpSession, data: string | Buffer, what: string): void {
  try {
    entry.proc.stdin.write(data)
  } catch (err) {
    console.error(`[rdp] ${what} write failed: ${toMessage(err)}`)
  }
}

function enqueueStdin(entry: RdpSession, task: () => Promise<void> | void): void {
  const next = (entry.stdinQueue ?? Promise.resolve()).then(task).catch((err: unknown) => {
    console.error(`[rdp] stdin task failed: ${toMessage(err)}`)
  })
  entry.stdinQueue = next
  void next.then(() => {
    if (entry.stdinQueue === next) entry.stdinQueue = null
  })
}

function writeStdin(entry: RdpSession, data: string | Buffer, what: string): void {
  if (entry.stdinQueue) enqueueStdin(entry, () => writeStdinNow(entry, data, what))
  else writeStdinNow(entry, data, what)
}

// Reads the local clipboard and offers it to the session, unless it is empty,
// what the session already has, or over the cap.
async function offerLocalClipboard(entry: RdpSession): Promise<void> {
  const text = await clipboard.readText()
  if (!text || text === entry.lastClipboard) return
  const command = encodeClipboardCommand(text)
  if (!command) {
    console.error(`[rdp] clipboard text over ${MAX_CLIPBOARD_BYTES} bytes not sent to the session`)
    return
  }
  entry.lastClipboard = text
  writeStdinNow(entry, command, 'clipboard')
}

function disposeSession(id: string): void {
  const entry = sessions.get(id)
  if (!entry) return
  sessions.delete(id)
  entry.ended.abort()
  try {
    entry.proc.kill()
  } catch (err) {
    console.error(`[rdp] kill ${id}: ${toMessage(err)}`)
  }
}

export function disposeRdpSessionsForSender(senderId: number): void {
  for (const [id, entry] of sessions) {
    if (entry.sender.id === senderId) disposeSession(id)
  }
}

function logStray(id: string, entry: RdpSession, sample: Buffer, count: number): void {
  if (entry.strays >= MAX_STRAY_LOGS) return
  entry.strays++
  const ascii = sample.toString('latin1').replace(/[^\x20-\x7e]/g, '.')
  console.error(
    `[rdp] ${id}: skipped ${count} stray bytes on stdout — ascii="${ascii}"${count > sample.length ? ' …' : ''}`,
  )
}

function receiveClipboard(id: string, entry: RdpSession, utf8: Buffer): void {
  const text = decodeRemoteClipboard(utf8, process.platform)
  if (text === null) {
    console.error(`[rdp] ${id}: dropped clipboard text that was not valid UTF-8`)
    return
  }
  entry.lastClipboard = text
  clipboard.writeText(text).catch((err: unknown) => {
    console.error(`[rdp] ${id}: could not write the local clipboard: ${toMessage(err)}`)
  })
}

// The sidecar holds the connection, with nothing sent to the server yet, until
// this answers.
async function answerCertificate(entry: RdpSession, asked: RdpCertificateQuestion): Promise<void> {
  const accepted = await verifyRdpCertificate(asked, entry.ended.signal)
  if (!entry.ended.signal.aborted) {
    writeStdinNow(entry, `ca ${asked.question} ${accepted ? 1 : 0}\n`, 'certificate answer')
  }
}

function sendToRenderer(entry: RdpSession, channel: string, ...args: unknown[]): void {
  if (!entry.sender.isDestroyed()) entry.sender.send(channel, ...args)
}

function streamParserFor(id: string, entry: RdpSession, target: { host: string; port: number; scale: number }): RdpStreamParser {
  return new RdpStreamParser({
    onFrame: (frame) => {
      entry.sentSeq = frame.seq
      sendToRenderer(entry, 'rdp:frame', id, frame)
    },
    onCursor: (cursor) => sendToRenderer(entry, 'rdp:cursor', id, cursor),
    onClipboard: (utf8) => receiveClipboard(id, entry, utf8),
    onDisplayControl: (available) => {
      rememberDisplayControl(target.host, target.port, available)
      if (!available && target.scale > MIN_SCALE) sendToRenderer(entry, 'rdp:scale-unsupported', id)
    },
    onCertificate: (asked) => void answerCertificate(entry, asked),
    onStray: (sample, count) => logStray(id, entry, sample, count),
  })
}

export function registerRdpHandlers(): void {
  ipcMain.handle('rdp:connect', (event, rawConfig: unknown) => {
    const config = rawConfig as Record<string, unknown>
    const host = config?.host
    const username = config?.username
    const password = config?.password
    if (typeof host !== 'string' || !host) throw new ValidationError('Host is required')
    if (typeof username !== 'string' || !username) throw new ValidationError('Username is required')
    if (typeof password !== 'string') throw new ValidationError('Password is required')
    // The password is one line of the sidecar's stdin; what follows is commands.
    if (/[\r\n]/.test(password)) throw new ValidationError('The password must not contain line breaks')

    const clamp = (v: unknown, lo: number, hi: number, dflt: number): number =>
      typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt
    const port = clamp(config.port, 1, 65535, 3389)
    const { width, height, scale } = connectGeometry(host, port, {
      width: clamp(config.width, MIN_DESKTOP, MAX_DESKTOP, 1280),
      height: clamp(config.height, MIN_DESKTOP, MAX_DESKTOP, 800),
      scale: clamp(config.scale, MIN_SCALE, MAX_SCALE, MIN_SCALE),
    })

    const bin = sidecarPath()
    if (!existsSync(bin)) {
      throw new ConnectionError(
        'RDP sidecar binary not found. Build it: cd native/rdp-spike && make rdp-sidecar',
      )
    }

    const proc = spawn(
      bin,
      [host, String(port), username, String(width), String(height), String(scale)],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    )

    // Write password to stdin instead of passing as command-line argument.
    // The error handler matters: if the sidecar dies before reading (bad
    // binary, instant crash), the write EPIPEs, and an unhandled stream
    // 'error' would take down the whole main process.
    proc.stdin.on('error', (err) => {
      console.error(`[rdp] stdin write failed: ${toMessage(err)}`)
    })
    // The password is the first stdin line. Keep stdin OPEN afterwards: it
    // doubles as the input channel — rdp:input writes "mv/md/kd/…" lines and
    // rdp:clipboard-sync writes "ct" text, which the sidecar's reader thread
    // consumes. disposeSession kills the process to
    // end the session (closing stdin would also stop it).
    proc.stdin.write(password + '\n')

    const id = randomUUID()
    const entry: RdpSession = {
      proc,
      sender: event.sender,
      strays: 0,
      sentSeq: 0,
      ackedSeq: 0,
      lastClipboard: null,
      stdinQueue: null,
      ended: new AbortController(),
    }
    sessions.set(id, entry)

    // The sidecar prints outcome lines ("[sidecar] ...") to stderr alongside
    // FreeRDP's verbose logs. Failures use a "[sidecar] error: ..." prefix —
    // prefer those for the close reason so an informational line (cert
    // fingerprint, "connected") never masks the actual failure.
    let lastSidecarMsg: string | null = null
    let lastSidecarError: string | null = null

    const parser = streamParserFor(id, entry, { host, port, scale })
    proc.stdout.on('data', (chunk: Buffer) => parser.push(chunk))

    // Sidecar diagnostics (connect status, errors) come on stderr.
    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      console.error(`[rdp-sidecar ${id}] ${text.trimEnd()}`)
      for (const line of text.split('\n')) {
        const m = /\[sidecar\](.*)/.exec(line)
        if (!m) continue
        const msg = m[1].trim()
        if (!msg) continue
        lastSidecarMsg = msg
        if (msg.startsWith('error:')) {
          const detail = msg.slice('error:'.length).trim()
          if (detail) lastSidecarError = detail
        }
      }
    })

    proc.on('error', (err) => {
      sessions.delete(id)
      entry.ended.abort()
      if (!event.sender.isDestroyed()) event.sender.send('rdp:closed', id, toMessage(err))
    })

    proc.on('exit', (code) => {
      sessions.delete(id)
      entry.ended.abort()
      if (!event.sender.isDestroyed()) {
        const reason =
          code === 0 ? null : lastSidecarError ?? lastSidecarMsg ?? `sidecar exited (${code})`
        event.sender.send('rdp:closed', id, reason)
      }
    })

    return id
  })

  ipcMain.handle('rdp:disconnect', (event, rawId: unknown) => {
    requireSession(event, rawId)
    disposeSession(rawId as string)
  })

  // High-frequency input (pointer moves, key events, resizes). Fire-and-forget
  // via .on rather than invoke, so there's no per-event round-trip ack. Each
  // message is one line in the sidecar's stdin grammar; anything that doesn't
  // match it exactly (extra lines, non-ASCII, numbers out of range) is dropped.
  ipcMain.on('rdp:input', (event, rawId: unknown, rawLine: unknown) => {
    if (!isValidInputLine(rawLine)) return
    const entry = findOwnedSession(event, rawId)
    if (entry) writeStdin(entry, rawLine + '\n', 'input')
  })

  // The renderer has painted every frame up to `rawSeq`; the sidecar sends the
  // next one. Skips the clipboard queue: it changes nothing about input order.
  ipcMain.on('rdp:ack', (event, rawId: unknown, rawSeq: unknown) => {
    const entry = findOwnedSession(event, rawId)
    if (!entry || typeof rawSeq !== 'number' || !Number.isInteger(rawSeq)) return
    if (rawSeq <= entry.ackedSeq || rawSeq > entry.sentSeq) return
    entry.ackedSeq = rawSeq
    writeStdinNow(entry, `ak ${rawSeq}\n`, 'acknowledgement')
  })

  // Offer the local clipboard text to the session. The renderer only says
  // when (focus, paste); the text itself is read here, so the renderer never
  // supplies what gets sent.
  ipcMain.on('rdp:clipboard-sync', (event, rawId: unknown) => {
    const entry = findOwnedSession(event, rawId)
    if (!entry) return
    // A window in the background must not be able to push the clipboard into
    // a remote session; syncing only follows the user's own focus or paste.
    if (!entry.sender.isFocused()) return
    enqueueStdin(entry, () => offerLocalClipboard(entry))
  })
}
