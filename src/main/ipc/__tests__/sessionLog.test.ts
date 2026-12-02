import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { home } = vi.hoisted(() => {
  const { mkdtempSync, realpathSync } = require('node:fs') as typeof import('node:fs')
  const { tmpdir } = require('node:os') as typeof import('node:os')
  const { join: joinPath } = require('node:path') as typeof import('node:path')
  return { home: realpathSync(mkdtempSync(joinPath(tmpdir(), 'noxed-sessionlog-'))) }
})
vi.mock('node:os', async (orig) => ({ ...(await orig<typeof import('node:os')>()), homedir: () => home }))

const handlers = new Map<string, (...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => handlers.set(ch, fn)) },
}))
const stored = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, sessions: new Map<string, Record<string, unknown>>() }))
vi.mock('../settings', () => ({
  getStoredSettings: () => stored.settings,
  setStoredSetting: (key: string, value: unknown) => { stored.settings[key] = value },
}))
vi.mock('../sessions', () => ({ getSessionById: (id: string) => stored.sessions.get(id) }))

import {
  connectionFolderName,
  createAnsiStripper,
  defaultLogDir,
  logFileName,
  logShellOutput,
  registerSessionLogHandlers,
  resolveLogDir,
  SessionRecorder,
  shouldRecordByDefault,
  trackShell,
  untrackShell,
  MAX_BUFFERED_BYTES,
} from '../sessionLog'
import { NotFoundError, OwnershipError, ValidationError } from '../errors'

registerSessionLogHandlers()

afterAll(() => rmSync(home, { recursive: true, force: true }))

const logRoot = join(home, 'logs')

function fakeSender(id = 1) {
  return { id, isDestroyed: () => false, send: vi.fn() }
}

function filesIn(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir) : []
}

function onlyLogFile(connection: string): string {
  const files = filesIn(join(logRoot, connection))
  expect(files).toHaveLength(1)
  return join(logRoot, connection, files[0])
}

beforeEach(() => {
  rmSync(logRoot, { recursive: true, force: true })
  stored.settings = { sessionLogDir: logRoot, sessionLogDefault: false, sessionLogRaw: false }
  stored.sessions.clear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('createAnsiStripper', () => {
  const strip = (...chunks: string[]) => {
    const s = createAnsiStripper()
    return chunks.map(s).join('')
  }

  it('passes plain text through untouched', () => {
    expect(strip('hello\tworld\n', 'héllo ✓\n')).toBe('hello\tworld\nhéllo ✓\n')
  })

  it('removes colours, cursor movement and screen control', () => {
    expect(strip('\x1b[1;31mred\x1b[0m \x1b[2J\x1b[H\x1b[?25lok\x1b[K')).toBe('red ok')
  })

  it('removes window titles and hyperlinks (OSC) ended by BEL or ST', () => {
    expect(strip('\x1b]0;user@host: ~\x07$ ')).toBe('$ ')
    expect(strip('\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\')).toBe('link')
  })

  it('removes charset switches, keypad modes and DCS strings', () => {
    expect(strip('\x1b(Ba\x1b=b\x1b>c\x1bPq#0;2;0;0;0\x1b\\d')).toBe('abcd')
  })

  it('strips a sequence split across chunks', () => {
    expect(strip('one\x1b', '[3', '2mtwo\x1b]0;ti', 'tle\x07three')).toBe('onetwothree')
  })

  it('turns CRLF into LF and drops other control characters', () => {
    expect(strip('a\r\nb\x07\x08c\x00\r\n')).toBe('a\nbc\n')
  })

  it('handles 8-bit CSI', () => {
    expect(strip('\u009b31mx')).toBe('x')
  })

  it('gives up on an unterminated sequence instead of swallowing the rest of the log', () => {
    const out = strip(`\x1b]0;${'x'.repeat(5000)}`, 'after')
    expect(out.endsWith('after')).toBe(true)
  })
})

describe('logFileName', () => {
  it('names files by local start time, with a counter for repeats in the same second', () => {
    const at = new Date(2026, 0, 5, 9, 3, 7)
    expect(logFileName(at)).toBe('2026-01-05_09-03-07.log')
    expect(logFileName(at, 1)).toBe('2026-01-05_09-03-07-2.log')
  })
})

describe('connectionFolderName', () => {
  it('keeps ordinary names', () => {
    expect(connectionFolderName('Prod Web')).toBe('Prod Web')
    expect(connectionFolderName('deploy@web.example.com')).toBe('deploy@web.example.com')
  })

  it('can never climb out of the log folder', () => {
    expect(connectionFolderName('../../etc')).toBe('_.._etc')
    expect(connectionFolderName('..')).toBe('connection')
    expect(connectionFolderName('a/b\\c')).toBe('a_b_c')
  })

  it('replaces reserved characters and Windows device names', () => {
    expect(connectionFolderName('a:b*c?"<>|\x01')).toBe('a_b_c______')
    expect(connectionFolderName('CON')).toBe('_CON')
    expect(connectionFolderName('lpt1.txt')).toBe('_lpt1.txt')
  })

  it('trims, caps and falls back to a generic name', () => {
    expect(connectionFolderName('  .hidden. ')).toBe('hidden')
    expect(connectionFolderName('x'.repeat(200))).toHaveLength(80)
    expect(connectionFolderName('   ')).toBe('connection')
  })
})

describe('resolveLogDir', () => {
  it('defaults to Documents/noxed-logs in the home folder', () => {
    expect(defaultLogDir()).toBe(join(home, 'Documents', 'noxed-logs'))
    expect(resolveLogDir('')).toBe(join(home, 'Documents', 'noxed-logs'))
    expect(resolveLogDir(undefined)).toBe(join(home, 'Documents', 'noxed-logs'))
  })

  it('accepts an absolute folder inside home', () => {
    expect(resolveLogDir(join(home, 'a', 'b'))).toBe(join(home, 'a', 'b'))
  })

  it('refuses relative, home-relative, outside-home and null-byte paths', () => {
    expect(() => resolveLogDir('logs')).toThrow('absolute path')
    expect(() => resolveLogDir('~/logs')).toThrow('absolute path')
    expect(() => resolveLogDir('/etc/noxed')).toThrow('inside your home directory')
    expect(() => resolveLogDir(join(home, '..', 'elsewhere'))).toThrow('inside your home directory')
    expect(() => resolveLogDir(`${home}/a\0b`)).toThrow('null bytes')
    expect(() => resolveLogDir(`/${'a'.repeat(2000)}`)).toThrow('too long')
  })

  it('refuses a folder that is a symlink out of home', () => {
    const link = join(home, 'escape')
    if (!existsSync(link)) symlinkSync('/tmp', link)
    expect(() => resolveLogDir(join(link, 'logs'))).toThrow(ValidationError)
  })
})

describe('SessionRecorder', () => {
  it('writes stripped output to <dir>/<connection>/<timestamp>.log, owner-only', async () => {
    const onError = vi.fn()
    const recorder = new SessionRecorder({ raw: false, onError })
    const started = recorder.start(logRoot, 'Prod Web', new Date(2026, 4, 1, 12, 0, 0))
    // Output before the file is open is kept, not lost.
    recorder.write('\x1b[32mbefore\x1b[0m\r\n')
    await started
    recorder.write('after\n')
    await recorder.stop()
    const path = join(logRoot, 'Prod Web', '2026-05-01_12-00-00.log')
    expect(recorder.path).toBe(path)
    expect(readFileSync(path, 'utf8')).toBe('before\nafter\n')
    if (process.platform !== 'win32') {
      expect(statSync(path).mode & 0o777).toBe(0o600)
      expect(statSync(join(logRoot, 'Prod Web')).mode & 0o777).toBe(0o700)
    }
    expect(onError).not.toHaveBeenCalled()
  })

  it('keeps escape sequences in raw mode', async () => {
    const recorder = new SessionRecorder({ raw: true, onError: vi.fn() })
    await recorder.start(logRoot, 'raw')
    recorder.write('\x1b[31mred\x1b[0m\r\n')
    await recorder.stop()
    expect(readFileSync(onlyLogFile('raw'), 'utf8')).toBe('\x1b[31mred\x1b[0m\r\n')
  })

  it('never overwrites: two recordings in the same second get separate files', async () => {
    const at = new Date(2026, 4, 1, 12, 0, 0)
    const a = new SessionRecorder({ raw: false, onError: vi.fn() })
    const b = new SessionRecorder({ raw: false, onError: vi.fn() })
    await Promise.all([a.start(logRoot, 'pane', at), b.start(logRoot, 'pane', at)])
    a.write('a')
    b.write('b')
    await Promise.all([a.stop(), b.stop()])
    expect(filesIn(join(logRoot, 'pane')).sort()).toEqual(['2026-05-01_12-00-00-2.log', '2026-05-01_12-00-00.log'])
  })

  it('stopping before the file opens still flushes and closes it, and later output is ignored', async () => {
    const recorder = new SessionRecorder({ raw: false, onError: vi.fn() })
    void recorder.start(logRoot, 'early')
    recorder.write('kept\n')
    await recorder.stop()
    recorder.write('ignored\n')
    expect(readFileSync(onlyLogFile('early'), 'utf8')).toBe('kept\n')
    // A second stop is the same close, not a new one.
    await expect(recorder.stop()).resolves.toBeUndefined()
  })

  it('reports a folder it cannot create once, and drops output without throwing', async () => {
    mkdirSync(logRoot, { recursive: true })
    writeFileSync(join(logRoot, 'blocked'), 'a file, not a folder')
    const onError = vi.fn()
    const recorder = new SessionRecorder({ raw: false, onError })
    await recorder.start(logRoot, 'blocked')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(() => recorder.write('more')).not.toThrow()
    await expect(recorder.stop()).resolves.toBeUndefined()
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('reports a write failure once and stops writing', async () => {
    const onError = vi.fn()
    const recorder = new SessionRecorder({ raw: false, onError })
    await recorder.start(logRoot, 'diskfull')
    const stream = (recorder as unknown as { stream: NodeJS.EventEmitter }).stream
    stream.emit('error', Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }))
    stream.emit('error', new Error('again'))
    recorder.write('lost')
    await recorder.stop()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0].message).toContain('ENOSPC')
  })

  it('holds a bounded amount of output while the file is opening', async () => {
    const recorder = new SessionRecorder({ raw: true, onError: vi.fn() })
    const started = recorder.start(logRoot, 'burst')
    const chunk = 'x'.repeat(1024 * 1024)
    for (let i = 0; i < 6; i++) recorder.write(chunk)
    await started
    await recorder.stop()
    expect(statSync(onlyLogFile('burst')).size).toBeLessThanOrEqual(MAX_BUFFERED_BYTES)
  })
})

describe('shell tracking and handlers', () => {
  const invoke = (channel: string, sender: { id: number }, ...args: unknown[]) => handlers.get(channel)!({ sender }, ...args)
  const opened = (sender: ReturnType<typeof fakeSender>) =>
    vi.waitFor(() => expect(sender.send).toHaveBeenCalledWith('sessionlog:changed', expect.any(String), expect.objectContaining({ recording: true, path: expect.any(String) })))

  it('records nothing unless the connection or the default asks', async () => {
    const sender = fakeSender()
    trackShell('s-off', sender as never, { label: 'quiet' })
    logShellOutput('s-off', 'output')
    expect(await invoke('sessionlog:status', sender, 's-off')).toEqual({ recording: false, path: null })
    await untrackShell('s-off')
    expect(filesIn(logRoot)).toEqual([])
  })

  it('a connection’s own setting overrides the global default', () => {
    stored.settings.sessionLogDefault = true
    stored.sessions.set('never', { id: 'never', recordOutput: false })
    stored.sessions.set('always', { id: 'always', recordOutput: true })
    stored.sessions.set('inherit', { id: 'inherit' })
    expect(shouldRecordByDefault('never')).toBe(false)
    expect(shouldRecordByDefault('inherit')).toBe(true)
    expect(shouldRecordByDefault(undefined)).toBe(true)
    stored.settings.sessionLogDefault = false
    expect(shouldRecordByDefault('always')).toBe(true)
  })

  it('starts recording a new shell by default, and closes the file when the shell ends', async () => {
    stored.settings.sessionLogDefault = true
    const sender = fakeSender()
    trackShell('s-on', sender as never, { label: 'Prod' })
    await opened(sender)
    logShellOutput('s-on', '\x1b[1mhello\x1b[0m\n')
    const status = await invoke('sessionlog:status', sender, 's-on') as { recording: boolean; path: string }
    expect(status.recording).toBe(true)
    await untrackShell('s-on')
    expect(readFileSync(status.path, 'utf8')).toBe('hello\n')
    expect(() => invoke('sessionlog:status', sender, 's-on')).toThrow(NotFoundError)
  })

  it('toggles recording for the current session', async () => {
    const sender = fakeSender()
    trackShell('s-toggle', sender as never, { label: 'Toggle' })
    await invoke('sessionlog:start', sender, 's-toggle')
    await opened(sender)
    logShellOutput('s-toggle', 'one\n')
    expect(await invoke('sessionlog:stop', sender, 's-toggle')).toEqual({ recording: false, path: null })
    logShellOutput('s-toggle', 'not recorded\n')
    expect(readFileSync(onlyLogFile('Toggle'), 'utf8')).toBe('one\n')
    await untrackShell('s-toggle')
  })

  it('only lets the window that owns a shell see or change its recording', () => {
    trackShell('s-owned', fakeSender(1) as never, { label: 'Owned' })
    expect(() => invoke('sessionlog:start', fakeSender(2), 's-owned')).toThrow(OwnershipError)
    expect(() => invoke('sessionlog:status', fakeSender(2), 's-owned')).toThrow(OwnershipError)
    expect(() => invoke('sessionlog:start', fakeSender(1), 42)).toThrow(ValidationError)
    expect(() => invoke('sessionlog:start', fakeSender(1), 'missing')).toThrow(NotFoundError)
    return untrackShell('s-owned')
  })

  it('reports a bad folder setting without stopping the shell', async () => {
    stored.settings.sessionLogDefault = true
    stored.settings.sessionLogDir = '/etc'
    const sender = fakeSender()
    trackShell('s-bad', sender as never, { label: 'Bad' })
    expect(sender.send).toHaveBeenCalledWith('sessionlog:changed', 's-bad', expect.objectContaining({ recording: false, error: expect.stringContaining('home directory') }))
    expect(() => logShellOutput('s-bad', 'x')).not.toThrow()
    expect(() => invoke('sessionlog:start', sender, 's-bad')).toThrow(ValidationError)
    await untrackShell('s-bad')
  })

  it('tells the window once when the log file cannot be written, and stops recording', async () => {
    mkdirSync(logRoot, { recursive: true })
    writeFileSync(join(logRoot, 'Fail'), 'a file where the folder should be')
    const sender = fakeSender()
    trackShell('s-fail', sender as never, { label: 'Fail' })
    await invoke('sessionlog:start', sender, 's-fail')
    await vi.waitFor(() => expect(sender.send).toHaveBeenCalledWith('sessionlog:changed', 's-fail', expect.objectContaining({ recording: false, error: expect.stringContaining('Session log stopped') })))
    logShellOutput('s-fail', 'still fine\n')
    expect(sender.send.mock.calls.filter(([, , status]) => (status as { error?: string }).error)).toHaveLength(1)
    expect(await invoke('sessionlog:status', sender, 's-fail')).toEqual({ recording: false, path: null })
    await untrackShell('s-fail')
  })

  describe('sessionlog:setDir', () => {
    it('creates and stores an absolute folder inside home', async () => {
      const dir = join(home, 'custom', 'logs')
      expect(await invoke('sessionlog:setDir', fakeSender(), dir)).toBe(dir)
      expect(existsSync(dir)).toBe(true)
      expect(stored.settings.sessionLogDir).toBe(dir)
    })

    it('refuses folders outside home or given relatively, storing nothing', async () => {
      stored.settings.sessionLogDir = logRoot
      await expect(invoke('sessionlog:setDir', fakeSender(), '/etc/logs')).rejects.toThrow('inside your home directory')
      await expect(invoke('sessionlog:setDir', fakeSender(), 'logs')).rejects.toThrow('absolute path')
      await expect(invoke('sessionlog:setDir', fakeSender(), 42)).rejects.toThrow(ValidationError)
      expect(stored.settings.sessionLogDir).toBe(logRoot)
    })

    it('an empty folder goes back to the default', async () => {
      expect(await invoke('sessionlog:setDir', fakeSender(), '')).toBe('')
      expect(stored.settings.sessionLogDir).toBe('')
    })
  })
})
