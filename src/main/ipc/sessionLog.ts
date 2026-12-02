import { ipcMain, type WebContents } from 'electron'
import { mkdir, open, type FileHandle } from 'node:fs/promises'
import type { WriteStream } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ConnectionError, NotFoundError, OwnershipError, ValidationError, toMessage } from './errors'
import { isAllowedWritableDir } from './security'
import { getSessionById } from './sessions'
import { getStoredSettings, setStoredSetting } from './settings'

// Session logs record only what the server sends (the shell's output). What
// the user types is never written here, so a password typed at a sudo prompt
// (which the server doesn't echo) never reaches the file.

/** Beyond this much unwritten output, new output is dropped rather than held in memory. */
export const MAX_BUFFERED_BYTES = 4 * 1024 * 1024
const MAX_FOLDER_NAME_LENGTH = 80
const MAX_NAME_ATTEMPTS = 50
// Unterminated escape sequences give up after this long, so a stray ESC can't
// swallow the rest of the log.
const MAX_SEQUENCE_LENGTH = 4096
const DROPPED_NOTE = '\n[noxed: some output was not logged because the disk could not keep up]\n'

export function defaultLogDir(): string {
  return join(homedir(), 'Documents', 'noxed-logs')
}

type StripState = 'text' | 'esc' | 'escIntermediate' | 'csi' | 'string' | 'stringEsc'

// OSC, DCS, SOS, PM and APC open a string that runs to its terminator; each
// has an 8-bit form and an `ESC x` form.
const C1_STRING_INTRODUCERS = new Set([0x9d, 0x90, 0x98, 0x9e, 0x9f])
const ESC_STRING_INTRODUCERS = new Set([0x5d, 0x50, 0x58, 0x5e, 0x5f])

function isLoggable(code: number): boolean {
  if (code === 0x0a || code === 0x09) return true
  return code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f)
}

function sequenceStart(code: number): StripState {
  if (code === 0x1b) return 'esc'
  if (code === 0x9b) return 'csi'
  return C1_STRING_INTRODUCERS.has(code) ? 'string' : 'text'
}

const SEQUENCE_STEPS: Record<Exclude<StripState, 'text'>, (code: number) => StripState> = {
  esc: (code) => {
    if (code === 0x5b) return 'csi'
    if (ESC_STRING_INTRODUCERS.has(code)) return 'string'
    if (code >= 0x20 && code <= 0x2f) return 'escIntermediate'
    return code === 0x1b ? 'esc' : 'text'
  },
  escIntermediate: (code) => (code >= 0x30 && code <= 0x7e ? 'text' : 'escIntermediate'),
  csi: (code) => {
    if (code >= 0x40 && code <= 0x7e) return 'text'
    return code === 0x1b ? 'esc' : 'csi'
  },
  // OSC ends with BEL; every string type can end with ST (ESC \ or 0x9c).
  string: (code) => {
    if (code === 0x07 || code === 0x9c) return 'text'
    return code === 0x1b ? 'stringEsc' : 'string'
  },
  stringEsc: (code) => (code === 0x5c ? 'text' : 'string'),
}

/**
 * A stateful ANSI/VT stripper for terminal output that arrives in chunks: a
 * sequence split across two chunks is still removed whole. Keeps printable
 * text, newlines and tabs; drops CSI, OSC, DCS/APC/PM/SOS strings, other
 * escapes, carriage returns and remaining control characters.
 */
export function createAnsiStripper(): (chunk: string) => string {
  let state: StripState = 'text'
  let seqLength = 0
  return (chunk) => {
    if (state === 'text' && !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(chunk)) return chunk
    let out = ''
    for (const ch of chunk) {
      const code = ch.codePointAt(0) as number
      if (state !== 'text' && ++seqLength > MAX_SEQUENCE_LENGTH) state = 'text'
      if (state !== 'text') {
        state = SEQUENCE_STEPS[state](code)
        continue
      }
      state = sequenceStart(code)
      if (state !== 'text') seqLength = 0
      else if (isLoggable(code)) out += ch
    }
    return out
  }
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0')
}

/** `YYYY-MM-DD_HH-MM-SS.log` in local time, with `-N` before the extension for a repeat in the same second. */
export function logFileName(date: Date, repeat = 0): string {
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`
  return repeat > 0 ? `${stamp}-${repeat + 1}.log` : `${stamp}.log`
}

function trimSpacesAndDots(text: string): string {
  const isSpaceOrDot = (ch: string): boolean => ch === '.' || /\s/.test(ch)
  let start = 0
  let end = text.length
  while (start < end && isSpaceOrDot(text[start])) start++
  while (end > start && isSpaceOrDot(text[end - 1])) end--
  return text.slice(start, end)
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/**
 * A folder name for a connection that's safe on every platform: no path
 * separators, reserved characters, leading/trailing dots or spaces, or
 * Windows device names, so a label can never point outside the log folder.
 */
export function connectionFolderName(label: string): string {
  let name = label
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
  name = trimSpacesAndDots(trimSpacesAndDots(name).slice(0, MAX_FOLDER_NAME_LENGTH))
  if (WINDOWS_RESERVED.test(name)) name = `_${name}`
  return name || 'connection'
}

/** The validated log folder for a stored setting; an empty setting means the default. */
export function resolveLogDir(setting: unknown): string {
  const raw = typeof setting === 'string' && setting.trim() !== '' ? setting : defaultLogDir()
  const check = isAllowedWritableDir(raw)
  if (!check.ok) throw new ValidationError(`Session log folder: ${check.reason}`)
  return check.resolved
}

/** Creates the folder (and parents) owner-only, then checks it still resolves inside home. */
async function ensureDir(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const check = isAllowedWritableDir(dir)
  if (!check.ok) throw new ValidationError(`Session log folder: ${check.reason}`)
  return check.resolved
}

// 'wx' never overwrites: a second recording in the same second (split panes
// opening together) gets the next free name.
async function openUniqueLogFile(dir: string, date: Date): Promise<{ handle: FileHandle; path: string }> {
  for (let repeat = 0; repeat < MAX_NAME_ATTEMPTS; repeat++) {
    const path = join(dir, logFileName(date, repeat))
    try {
      return { handle: await open(path, 'wx', 0o600), path }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw new ConnectionError('Could not find a free log file name')
}

export interface RecorderOptions {
  /** Keep escape sequences instead of stripping them. */
  raw: boolean
  /** Called at most once, when the file can't be opened or written. */
  onError: (err: Error) => void
  /** Called once the file is open. */
  onOpen?: (path: string) => void
}

/**
 * Writes one terminal session's output to a log file through a buffered
 * stream. Writes never wait on the disk: output that arrives before the file
 * is open is held briefly, and a disk that can't keep up or fails loses log
 * output, never terminal output.
 */
export class SessionRecorder {
  private stream: WriteStream | null = null
  private pending: string[] = []
  private pendingBytes = 0
  private stopped = false
  private failed = false
  private dropped = false
  private readonly strip: ((chunk: string) => string) | null
  private starting: Promise<void> | null = null
  private finished: Promise<void> | null = null
  path: string | null = null

  constructor(private readonly options: RecorderOptions) {
    this.strip = options.raw ? null : createAnsiStripper()
  }

  /** Opens `<dir>/<connection>/<timestamp>.log`. Failures go to onError, never thrown. */
  start(logDir: string, connectionLabel: string, now = new Date()): Promise<void> {
    this.starting ??= this.open(logDir, connectionLabel, now)
    return this.starting
  }

  private async open(logDir: string, connectionLabel: string, now: Date): Promise<void> {
    try {
      const dir = await ensureDir(join(logDir, connectionFolderName(connectionLabel)))
      const { handle, path } = await openUniqueLogFile(dir, now)
      if (this.failed) {
        await handle.close()
        return
      }
      this.path = path
      const stream = handle.createWriteStream({ encoding: 'utf8' })
      this.stream = stream
      stream.on('error', (err) => this.fail(err))
      stream.on('drain', () => {
        if (!this.dropped || this.failed) return
        this.dropped = false
        stream.write(DROPPED_NOTE)
      })
      for (const chunk of this.pending) stream.write(chunk)
      this.pending = []
      this.pendingBytes = 0
      if (!this.stopped) this.options.onOpen?.(path)
    } catch (err) {
      this.fail(err)
    }
  }

  write(data: string): void {
    if (this.stopped || this.failed) return
    const text = this.strip ? this.strip(data) : data
    if (text === '') return
    if (!this.stream) {
      if (this.pendingBytes + text.length > MAX_BUFFERED_BYTES) return
      this.pending.push(text)
      this.pendingBytes += text.length
      return
    }
    if (this.stream.writableLength > MAX_BUFFERED_BYTES) {
      this.dropped = true
      return
    }
    this.stream.write(text)
  }

  /** Flushes and closes the file, waiting for it to open first; resolves once it's closed (or has failed). */
  stop(): Promise<void> {
    this.stopped = true
    this.finished ??= (this.starting ?? Promise.resolve()).then(() => {
      const stream = this.stream
      if (!stream || this.failed || stream.destroyed) return
      return new Promise<void>((resolve) => {
        stream.once('close', () => resolve())
        stream.once('error', () => resolve())
        stream.end()
      })
    })
    return this.finished
  }

  private fail(err: unknown): void {
    if (this.failed) return
    this.failed = true
    this.pending = []
    this.pendingBytes = 0
    this.stream?.destroy()
    this.options.onError(err instanceof Error ? err : new Error(toMessage(err)))
  }
}

export interface ShellLogInfo {
  /** Folder name source: the saved connection's name, or user@host. */
  label: string
  /** The saved connection, whose own setting overrides the global default. */
  sessionId?: string
}

export interface RecordingStatus {
  recording: boolean
  path: string | null
  error?: string
}

interface TrackedShell {
  sender: WebContents
  label: string
  recorder: SessionRecorder | null
}

const shells = new Map<string, TrackedShell>()

function statusOf(shell: TrackedShell): RecordingStatus {
  return { recording: shell.recorder !== null, path: shell.recorder?.path ?? null }
}

function notify(streamId: string, shell: TrackedShell, extra: Partial<RecordingStatus> = {}): void {
  if (shell.sender.isDestroyed()) return
  try {
    shell.sender.send('sessionlog:changed', streamId, { ...statusOf(shell), ...extra })
  } catch (err) {
    console.error(`[sessionlog] could not report status for ${streamId}: ${toMessage(err)}`)
  }
}

function startRecording(streamId: string, shell: TrackedShell): void {
  const settings = getStoredSettings()
  const logDir = resolveLogDir(settings.sessionLogDir)
  const recorder = new SessionRecorder({
    raw: settings.sessionLogRaw === true,
    onOpen: () => {
      if (shell.recorder === recorder) notify(streamId, shell)
    },
    onError: (err) => {
      if (shell.recorder !== recorder) return
      shell.recorder = null
      console.error(`[sessionlog] recording ${streamId} stopped: ${toMessage(err)}`)
      notify(streamId, shell, { error: `Session log stopped: ${toMessage(err)}` })
    },
  })
  shell.recorder = recorder
  void recorder.start(logDir, shell.label)
}

function stopRecording(shell: TrackedShell): Promise<void> {
  const recorder = shell.recorder
  shell.recorder = null
  return recorder?.stop() ?? Promise.resolve()
}

/** Whether a new shell for this connection starts recording on its own. */
export function shouldRecordByDefault(sessionId: string | undefined): boolean {
  const own = sessionId ? getSessionById(sessionId)?.recordOutput : undefined
  return typeof own === 'boolean' ? own : getStoredSettings().sessionLogDefault === true
}

/** Registers a new shell, starting a recording if its connection (or the default) asks for one. */
export function trackShell(streamId: string, sender: WebContents, info: ShellLogInfo): void {
  const shell: TrackedShell = { sender, label: info.label, recorder: null }
  shells.set(streamId, shell)
  if (!shouldRecordByDefault(info.sessionId)) return
  try {
    startRecording(streamId, shell)
  } catch (err) {
    // A bad folder setting must not stop the shell from opening.
    notify(streamId, shell, { error: toMessage(err) })
  }
}

export function logShellOutput(streamId: string, data: string): void {
  shells.get(streamId)?.recorder?.write(data)
}

/** The shell ended: close its log file. */
export function untrackShell(streamId: string): Promise<void> {
  const shell = shells.get(streamId)
  if (!shell) return Promise.resolve()
  shells.delete(streamId)
  return stopRecording(shell)
}

function requireOwnedShell(senderId: number, rawStreamId: unknown): TrackedShell {
  if (typeof rawStreamId !== 'string' || rawStreamId.length === 0 || rawStreamId.length > 64) {
    throw new ValidationError('Invalid SSH stream id')
  }
  const shell = shells.get(rawStreamId)
  if (!shell) throw new NotFoundError('SSH session')
  if (shell.sender.id !== senderId) throw new OwnershipError('SSH session')
  return shell
}

export function registerSessionLogHandlers(): void {
  ipcMain.handle('sessionlog:defaultDir', () => defaultLogDir())

  ipcMain.handle('sessionlog:status', (event, rawStreamId: unknown) => statusOf(requireOwnedShell(event.sender.id, rawStreamId)))

  ipcMain.handle('sessionlog:start', (event, rawStreamId: unknown) => {
    const shell = requireOwnedShell(event.sender.id, rawStreamId)
    if (!shell.recorder) startRecording(rawStreamId as string, shell)
    return statusOf(shell)
  })

  ipcMain.handle('sessionlog:stop', async (event, rawStreamId: unknown) => {
    const shell = requireOwnedShell(event.sender.id, rawStreamId)
    await stopRecording(shell)
    return statusOf(shell)
  })

  // Validated and created here, not through settings:set, so a bad folder is
  // refused with a reason before anything tries to write into it.
  ipcMain.handle('sessionlog:setDir', async (_event, rawDir: unknown) => {
    if (rawDir === '') {
      setStoredSetting('sessionLogDir', '')
      return ''
    }
    const check = isAllowedWritableDir(rawDir)
    if (!check.ok) throw new ValidationError(check.reason)
    const dir = await ensureDir(check.resolved)
    setStoredSetting('sessionLogDir', dir)
    return dir
  })
}
