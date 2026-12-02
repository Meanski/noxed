import { clipboard, ipcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { is } from '@electron-toolkit/utils'
import { NotFoundError, OwnershipError, ValidationError, ConnectionError, toMessage } from './errors'

// RDP via the FreeRDP sidecar (native/rdp-spike/rdp-sidecar). Same shape as
// localTerminal.ts spawning node-pty, but the payload is binary pixels instead
// of terminal text. The full wire protocol is documented in sidecar.c:
//
// - stdout: "NXF2" dirty-rect frames, forwarded to the renderer's canvas, and
//   "NXC1" clipboard text copied in the session, written to the local
//   clipboard here (the renderer never sees it).
// - stdin: the password line, then one input command per line (pointer, keys,
//   "rs" live resize) from the renderer, validated below, plus "ct" clipboard
//   text that only this file composes, from the local clipboard.

interface RdpSession {
  proc: ChildProcessWithoutNullStreams
  sender: WebContents
  // Accumulates partial stdout until a full frame is available.
  buffer: Buffer
  // How many times we've had to resync past stray bytes — capped logging.
  resyncs: number
  // The text last exchanged with the session, either way, so a focus or paste
  // doesn't send the session its own copy back.
  lastClipboard: string | null
  // Set while a clipboard read is in flight (Electron's clipboard API is
  // async). Later stdin writes chain onto it so they keep IPC order: a paste
  // chord sent right after a sync must not overtake the text.
  stdinQueue: Promise<void> | null
}

const sessions = new Map<string, RdpSession>()

// Frame header (all LE): "NXF2" + u32 descW + u32 descH + u32 x + u32 y +
// u32 w + u32 h + u32 dataLen. Each message is one dirty rectangle blitted at
// (x,y) onto a descW×descH canvas — see sidecar.c.
const FRAME_MAGIC = Buffer.from('NXF2', 'ascii')
const FRAME_HEADER_BYTES = 32
// Clipboard header (LE): "NXC1" + u32 len, then len bytes of UTF-8.
const CLIP_MAGIC = Buffer.from('NXC1', 'ascii')
const CLIP_HEADER_BYTES = 8
// Guardrail: reject absurd frame sizes so a desync can't make us buffer forever.
const MAX_FRAME_BYTES = 64 * 1024 * 1024
// Clipboard text crossing the boundary either way, in UTF-8 bytes. The sidecar
// enforces the same cap (SIDECAR_CLIPBOARD_MAX_BYTES).
export const MAX_CLIPBOARD_BYTES = 1024 * 1024
// Desktop size bounds for connect and live resize. 200 is the Display Control
// minimum; the top matches what parseFrameHeader accepts back.
const MIN_DESKTOP = 200
const MAX_DESKTOP = 7680
// The sidecar's stdin input grammar (see sidecar.c): a two-letter verb and
// two or three integers. Anything else is dropped at the trust boundary rather
// than handed to the sidecar's line parser. "ct" (clipboard text) is not in
// it: only this file composes that command, from the local clipboard.
const INPUT_LINE = /^(?:mv|md|mu|mw|kd|ku|uc|rs)(?: -?\d{1,6}){2,3}$/
// Cap how many resync events we log per session so a chatty stream can't spam.
const MAX_RESYNC_LOGS = 5

export function isValidInputLine(line: unknown): line is string {
  if (typeof line !== 'string' || !INPUT_LINE.test(line)) return false
  if (!line.startsWith('rs ')) return true
  const dims = line.slice(3).split(' ').map(Number)
  return dims.length === 2 && dims.every((d) => d >= MIN_DESKTOP && d <= MAX_DESKTOP)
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

// When the buffer doesn't start with a valid message, some non-protocol bytes
// leaked onto stdout (e.g. a library logging there). Skip forward to the next
// "NXF2" or "NXC1" so the stream self-heals instead of dying. Logs the stray
// bytes (capped) so we can see what's polluting the channel. Returns false if
// no magic is visible yet (so the caller waits for more data instead of
// dropping a partial header).
function resyncToMagic(id: string, entry: RdpSession): boolean {
  const hits = [entry.buffer.indexOf(FRAME_MAGIC, 1), entry.buffer.indexOf(CLIP_MAGIC, 1)].filter(
    (i) => i !== -1,
  )
  const idx = hits.length ? Math.min(...hits) : -1
  if (idx === -1) {
    // No magic anywhere; keep the trailing bytes that might be a split magic.
    if (entry.buffer.length > 3) {
      logStray(id, entry, entry.buffer.subarray(0, -3))
      entry.buffer = entry.buffer.subarray(-3)
    }
    return false
  }
  logStray(id, entry, entry.buffer.subarray(0, idx))
  entry.buffer = entry.buffer.subarray(idx)
  return true
}

function logStray(id: string, entry: RdpSession, stray: Buffer): void {
  if (stray.length === 0 || entry.resyncs >= MAX_RESYNC_LOGS) return
  entry.resyncs++
  const sample = stray.subarray(0, 96)
  const ascii = sample.toString('latin1').replace(/[^\x20-\x7e]/g, '.')
  console.error(
    `[rdp] resync ${id}: skipped ${stray.length} stray bytes on stdout` +
      ` — ascii="${ascii}"${stray.length > 96 ? ' …' : ''}`,
  )
}

interface FrameHeader {
  descW: number
  descH: number
  x: number
  y: number
  w: number
  h: number
  dataLen: number
}

// Validates the header at the buffer head. Returns null when it is not a
// plausible frame (bad magic, absurd dimensions, a rect outside the desktop, or
// a dataLen mismatch — e.g. a false "NXF2" matched inside pixel data) so the
// caller can resync.
function parseFrameHeader(buffer: Buffer): FrameHeader | null {
  if (!buffer.subarray(0, 4).equals(FRAME_MAGIC)) return null
  const descW = buffer.readUInt32LE(4)
  const descH = buffer.readUInt32LE(8)
  const x = buffer.readUInt32LE(12)
  const y = buffer.readUInt32LE(16)
  const w = buffer.readUInt32LE(20)
  const h = buffer.readUInt32LE(24)
  const dataLen = buffer.readUInt32LE(28)
  if (descW === 0 || descH === 0 || descW > MAX_DESKTOP || descH > MAX_DESKTOP) return null
  if (w === 0 || h === 0 || w > descW || h > descH) return null
  // x/y/w/h are unsigned; phrase the bounds check to avoid overflow.
  if (x > descW - w || y > descH - h) return null
  if (dataLen !== w * h * 4 || dataLen > MAX_FRAME_BYTES) return null
  return { descW, descH, x, y, w, h, dataLen }
}

// Each consume* takes one message off the front of the buffer. They return
// false when the buffer has to wait for more bytes.
function consumeFrame(id: string, entry: RdpSession): boolean {
  if (entry.buffer.length < FRAME_HEADER_BYTES) return false
  const header = parseFrameHeader(entry.buffer)
  if (!header) return resyncToMagic(id, entry)
  const total = FRAME_HEADER_BYTES + header.dataLen
  if (entry.buffer.length < total) return false
  if (!entry.sender.isDestroyed()) {
    // Copy out: the backing buffer is about to be sliced/reused.
    const { descW, descH, x, y, w, h } = header
    const pixels = Buffer.from(entry.buffer.subarray(FRAME_HEADER_BYTES, total))
    entry.sender.send('rdp:frame', id, { descW, descH, x, y, w, h, pixels })
  }
  entry.buffer = entry.buffer.subarray(total)
  return true
}

function consumeClipboard(id: string, entry: RdpSession): boolean {
  if (entry.buffer.length < CLIP_HEADER_BYTES) return false
  const len = entry.buffer.readUInt32LE(4)
  // An out-of-range length is either a desync or a sidecar breaking the
  // cap; never buffer toward it.
  if (len === 0 || len > MAX_CLIPBOARD_BYTES) return resyncToMagic(id, entry)
  const total = CLIP_HEADER_BYTES + len
  if (entry.buffer.length < total) return false
  const text = decodeRemoteClipboard(entry.buffer.subarray(CLIP_HEADER_BYTES, total), process.platform)
  entry.buffer = entry.buffer.subarray(total)
  if (text === null) {
    console.error(`[rdp] ${id}: dropped clipboard text that was not valid UTF-8`)
    return true
  }
  entry.lastClipboard = text
  clipboard.writeText(text).catch((err: unknown) => {
    console.error(`[rdp] ${id}: could not write the local clipboard: ${toMessage(err)}`)
  })
  return true
}

function consumeMessage(id: string, entry: RdpSession): boolean {
  if (entry.buffer.length < 4) return false
  const magic = entry.buffer.subarray(0, 4)
  if (magic.equals(FRAME_MAGIC)) return consumeFrame(id, entry)
  if (magic.equals(CLIP_MAGIC)) return consumeClipboard(id, entry)
  return resyncToMagic(id, entry)
}

// Pull every complete message out of the accumulated buffer and act on it.
function drainStdout(id: string, entry: RdpSession): void {
  for (;;) {
    if (!consumeMessage(id, entry)) return
  }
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

    const clamp = (v: unknown, lo: number, hi: number, dflt: number): number =>
      typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt
    const port = clamp(config.port, 1, 65535, 3389)
    const width = clamp(config.width, MIN_DESKTOP, MAX_DESKTOP, 1280)
    const height = clamp(config.height, MIN_DESKTOP, MAX_DESKTOP, 800)

    const bin = sidecarPath()
    if (!existsSync(bin)) {
      throw new ConnectionError(
        'RDP sidecar binary not found. Build it: cd native/rdp-spike && make rdp-sidecar',
      )
    }

    const proc = spawn(
      bin,
      [host, String(port), username, String(width), String(height)],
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
      buffer: Buffer.alloc(0),
      resyncs: 0,
      lastClipboard: null,
      stdinQueue: null,
    }
    sessions.set(id, entry)

    // The sidecar prints outcome lines ("[sidecar] ...") to stderr alongside
    // FreeRDP's verbose logs. Failures use a "[sidecar] error: ..." prefix —
    // prefer those for the close reason so an informational line (cert
    // fingerprint, "connected") never masks the actual failure.
    let lastSidecarMsg: string | null = null
    let lastSidecarError: string | null = null

    proc.stdout.on('data', (chunk: Buffer) => {
      entry.buffer = entry.buffer.length ? Buffer.concat([entry.buffer, chunk]) : chunk
      drainStdout(id, entry)
    })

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
      if (!event.sender.isDestroyed()) event.sender.send('rdp:closed', id, toMessage(err))
    })

    proc.on('exit', (code) => {
      sessions.delete(id)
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
  // match it exactly (extra lines, non-ASCII, oversized numbers, a desktop size
  // out of bounds) is dropped.
  ipcMain.on('rdp:input', (event, rawId: unknown, rawLine: unknown) => {
    if (!isValidInputLine(rawLine)) return
    const entry = findOwnedSession(event, rawId)
    if (entry) writeStdin(entry, rawLine + '\n', 'input')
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
