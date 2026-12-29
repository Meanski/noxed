import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { EventEmitter } from 'node:events'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  clipboard: { readText: vi.fn(), writeText: vi.fn() },
}))
vi.mock('node:child_process', () => ({
  spawn: vi.fn(),
}))
vi.mock('node:fs', () => ({
  existsSync: vi.fn(() => true),
}))
vi.mock('../rdpCertificates', () => ({ verifyRdpCertificate: vi.fn() }))
vi.mock('../rdpDisplay', () => ({
  connectGeometry: vi.fn((_host: string, _port: number, wanted: unknown) => wanted),
  rememberDisplayControl: vi.fn(),
}))
vi.mock('@electron-toolkit/utils', () => ({
  is: { dev: true },
}))

import { clipboard, ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  registerRdpHandlers,
  disposeRdpSessionsForSender,
  isValidInputLine,
  encodeClipboardCommand,
  decodeRemoteClipboard,
} from '../rdp'
import { verifyRdpCertificate } from '../rdpCertificates'
import { connectGeometry, rememberDisplayControl } from '../rdpDisplay'
import { MAX_CLIPBOARD_BYTES } from '../rdpStream'
import { ValidationError, NotFoundError, OwnershipError, ConnectionError } from '../errors'
import {
  certificateMessage,
  clipboardMessage as clip,
  cursorMessage,
  displayControlMessage,
  frameMessage as frame,
} from './rdpStreamMessages'

registerRdpHandlers()

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (...args: any[]) => any

function handler(channel: string): Handler {
  const call = (ipcMain.handle as Mock).mock.calls.find((c) => c[0] === channel)
  if (!call) throw new Error(`No handler registered for ${channel}`)
  return call[1] as Handler
}

function onHandler(channel: string): Handler {
  const call = (ipcMain.on as Mock).mock.calls.find((c) => c[0] === channel)
  if (!call) throw new Error(`No on-handler registered for ${channel}`)
  return call[1] as Handler
}

class FakeStdin extends EventEmitter {
  write = vi.fn()
  end = vi.fn()
}

class FakeProc extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  stdin = new FakeStdin()
  kill = vi.fn()
}

interface FakeEvent {
  sender: { id: number; isDestroyed: () => boolean; isFocused: Mock; send: Mock }
}

let senderSeq = 1
function makeEvent(destroyed = false): FakeEvent {
  return {
    sender: { id: senderSeq++, isDestroyed: () => destroyed, isFocused: vi.fn(() => true), send: vi.fn() },
  }
}

const VALID_CONFIG = { host: 'rdp.example.com', username: 'admin', password: 'secret' }

function connect(config: Record<string, unknown> = VALID_CONFIG, event: FakeEvent = makeEvent()) {
  const proc = new FakeProc()
  ;(spawn as Mock).mockReturnValueOnce(proc)
  const id = handler('rdp:connect')(event, config) as string
  return { proc, id, event }
}

/** Lets queued promise callbacks (the async clipboard read) run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  ;(existsSync as Mock).mockReturnValue(true)
  ;(clipboard.readText as Mock).mockReset().mockResolvedValue('')
  ;(clipboard.writeText as Mock).mockReset().mockResolvedValue(undefined)
})

describe('rdp:connect validation', () => {
  it('rejects missing or invalid host, username, and password', () => {
    const connectHandler = handler('rdp:connect')
    const event = makeEvent()
    expect(() => connectHandler(event, { username: 'u', password: 'p' })).toThrow(ValidationError)
    expect(() => connectHandler(event, { host: '', username: 'u', password: 'p' })).toThrow(ValidationError)
    expect(() => connectHandler(event, { host: 'h', password: 'p' })).toThrow(ValidationError)
    expect(() => connectHandler(event, { host: 'h', username: 'u', password: 42 })).toThrow(ValidationError)
    expect(() => connectHandler(event, null)).toThrow(ValidationError)
  })

  it('throws a ConnectionError when the sidecar binary is missing', () => {
    ;(existsSync as Mock).mockReturnValue(false)
    expect(() => handler('rdp:connect')(makeEvent(), VALID_CONFIG)).toThrow(ConnectionError)
  })

  it('spawns the sidecar with defaults when optional numbers are absent', () => {
    connect()
    const [, args, opts] = (spawn as Mock).mock.calls.at(-1)!
    expect(args).toEqual(['rdp.example.com', '3389', 'admin', '1280', '800', '100'])
    expect(opts).toEqual({ stdio: ['pipe', 'pipe', 'pipe'] })
  })

  it('clamps out-of-range port, width, and height', () => {
    connect({ ...VALID_CONFIG, port: 99_999, width: 100, height: 100_000 })
    const [, args] = (spawn as Mock).mock.calls.at(-1)!
    expect(args).toEqual(['rdp.example.com', '65535', 'admin', '200', '7680', '100'])
  })

  it('asks for the size and scale that suit the server', () => {
    ;(connectGeometry as Mock).mockReturnValueOnce({ width: 1440, height: 900, scale: 100 })
    connect({ ...VALID_CONFIG, width: 2880, height: 1800, scale: 200 })
    expect(connectGeometry).toHaveBeenLastCalledWith('rdp.example.com', 3389, { width: 2880, height: 1800, scale: 200 })
    expect((spawn as Mock).mock.calls.at(-1)![1].slice(3)).toEqual(['1440', '900', '100'])
  })

  it('refuses a password that would spill into the command stream', () => {
    const smuggled = { ...VALID_CONFIG, password: 'a\nca 1 1' }
    expect(() => handler('rdp:connect')(makeEvent(), smuggled)).toThrow(ValidationError)
  })

  it('writes the password to stdin and keeps it open for input', () => {
    const { proc } = connect()
    expect(proc.stdin.write).toHaveBeenCalledWith('secret\n')
    // stdin is NOT closed: it doubles as the input channel (rdp:input).
    expect(proc.stdin.end).not.toHaveBeenCalled()
  })

  it('survives a stdin write error (EPIPE from an instantly-dead sidecar)', () => {
    const { proc } = connect()
    expect(() => proc.stdin.emit('error', new Error('EPIPE'))).not.toThrow()
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('stdin write failed'))
  })
})

describe('rdp:input', () => {
  it('writes one input command line to the session stdin', () => {
    const { proc, id, event } = connect()
    onHandler('rdp:input')(event, id, 'mv 100 200')
    expect(proc.stdin.write).toHaveBeenCalledWith('mv 100 200\n')
  })

  it.each([
    ['embedded newline smuggling a second command', 'mv 1 2\nkd 30 0'],
    ['trailing newline', 'mv 1 2\n'],
    ['unknown verb', 'xx 1 2'],
    ['too few arguments', 'mv 1'],
    ['too many arguments', 'md 1 2 0 9'],
    ['non-numeric argument', 'mv a 2'],
    ['oversized number', 'mv 1234567 2'],
    ['non-ASCII padding', '\u0800'.repeat(85) + 'mv 1 2'],
    ['clipboard text, which only main composes', 'ct 5'],
    ['a certificate answer, which only main composes', 'ca 1 1'],
    ['a frame acknowledgement, which has its own channel', 'ak 1'],
    ['a resize below the minimum desktop', 'rs 199 600 100'],
  ])('drops a line that does not match the input grammar (%s)', (_label, line) => {
    const { proc, id, event } = connect()
    onHandler('rdp:input')(event, id, line)
    expect(proc.stdin.write).toHaveBeenCalledTimes(1) // password only
  })

  it('accepts every verb in the grammar, including negative wheel deltas', () => {
    const { proc, id, event } = connect()
    for (const line of ['md 1 2 0', 'mu 1 2 1', 'mw 5 5 -120', 'kd 72 1', 'ku 72 1', 'uc 1 233', 'ks 6', 'rs 1920 1080 150']) {
      onHandler('rdp:input')(event, id, line)
      expect(proc.stdin.write).toHaveBeenLastCalledWith(line + '\n')
    }
  })

  it('drops input for an unknown/unowned session without throwing', () => {
    const { proc, id } = connect()
    const other = makeEvent() // different sender → ownership mismatch
    expect(() => onHandler('rdp:input')(other, id, 'mv 1 2')).not.toThrow()
    expect(proc.stdin.write).toHaveBeenCalledTimes(1) // password only
    expect(proc.stdin.write).toHaveBeenCalledWith('secret\n')
  })

  it('ignores non-string payloads', () => {
    const { proc, id, event } = connect()
    onHandler('rdp:input')(event, id, 42)
    expect(proc.stdin.write).toHaveBeenCalledTimes(1) // password only
  })
})

describe('screen updates', () => {
  const ack = (event: FakeEvent, id: unknown, seq: unknown) => onHandler('rdp:ack')(event, id, seq)

  it('forwards frames and pointer shapes to the renderer', () => {
    const { proc, id, event } = connect()
    proc.stdout.emit('data', Buffer.concat([frame(8, 8, { seq: 1, rects: [[4, 6, 2, 2]] }), cursorMessage(1)]))
    expect(event.sender.send.mock.calls).toEqual([
      ['rdp:frame', id, expect.objectContaining({ seq: 1, descW: 8, descH: 8, rects: [{ x: 4, y: 6, w: 2, h: 2 }] })],
      ['rdp:cursor', id, { kind: 'hidden' }],
    ])
  })

  it('does not send frames to a destroyed sender', () => {
    const { proc, event } = connect(VALID_CONFIG, makeEvent(true))
    proc.stdout.emit('data', frame(1, 1))
    expect(event.sender.send).not.toHaveBeenCalled()
  })

  it('logs stray bytes, up to a limit', () => {
    const { proc } = connect()
    for (let i = 0; i < 20; i++) proc.stdout.emit('data', Buffer.from('some library log line'))
    const logged = (console.error as Mock).mock.calls.filter(([line]) => String(line).includes('stray bytes'))
    expect(logged).toHaveLength(5)
  })

  it('passes on that a frame was painted, once', () => {
    const { proc, id, event } = connect()
    proc.stdout.emit('data', Buffer.concat([frame(1, 1, { seq: 1 }), frame(1, 1, { seq: 2 })]))
    ack(event, id, 2)
    ack(event, id, 2)
    ack(event, id, 1)
    expect(proc.stdin.write.mock.calls.slice(1)).toEqual([['ak 2\n']])
  })

  it.each([
    ['a frame never sent', 2],
    ['a fraction', 0.5],
    ['zero', 0],
    ['a string', '1'],
    ['nothing', undefined],
  ])('ignores an acknowledgement of %s', (_label, seq) => {
    const { proc, id, event } = connect()
    proc.stdout.emit('data', frame(1, 1, { seq: 1 }))
    ack(event, id, seq)
    expect(proc.stdin.write).toHaveBeenCalledTimes(1) // password only
  })

  it('ignores acknowledgements from another window', () => {
    const { proc, id } = connect()
    proc.stdout.emit('data', frame(1, 1, { seq: 1 }))
    ack(makeEvent(), id, 1)
    expect(proc.stdin.write).toHaveBeenCalledTimes(1)
  })

  it('does not hold acknowledgements up behind a clipboard read', () => {
    ;(clipboard.readText as Mock).mockReturnValue(new Promise(() => {}))
    const { proc, id, event } = connect()
    proc.stdout.emit('data', frame(1, 1, { seq: 1 }))
    onHandler('rdp:clipboard-sync')(event, id)
    ack(event, id, 1)
    expect(proc.stdin.write).toHaveBeenLastCalledWith('ak 1\n')
  })
})

describe('display control', () => {
  it('remembers whether the server has it and says so when text will be small', () => {
    const { proc, id, event } = connect({ ...VALID_CONFIG, scale: 200 })
    proc.stdout.emit('data', displayControlMessage(0))
    expect(rememberDisplayControl).toHaveBeenLastCalledWith('rdp.example.com', 3389, false)
    expect(event.sender.send).toHaveBeenCalledWith('rdp:scale-unsupported', id)
  })

  it('stays quiet when nothing needed scaling or the server can', () => {
    const plain = connect()
    plain.proc.stdout.emit('data', displayControlMessage(0))
    expect(plain.event.sender.send).not.toHaveBeenCalled()
    const scaled = connect({ ...VALID_CONFIG, scale: 200 })
    scaled.proc.stdout.emit('data', displayControlMessage(1))
    expect(rememberDisplayControl).toHaveBeenLastCalledWith('rdp.example.com', 3389, true)
    expect(scaled.event.sender.send).not.toHaveBeenCalled()
  })
})

describe('server certificate', () => {
  it.each([[true, 'ca 3 1\n'], [false, 'ca 3 0\n']])('answers the sidecar when the decision is %s', async (accepted, line) => {
    ;(verifyRdpCertificate as Mock).mockResolvedValueOnce(accepted)
    const { proc } = connect()
    proc.stdout.emit('data', certificateMessage(3, 'rdp.example.com', 3389, 'PEM'))
    await flush()
    expect(verifyRdpCertificate).toHaveBeenLastCalledWith(
      { question: 3, host: 'rdp.example.com', port: 3389, pem: 'PEM' },
      expect.any(AbortSignal),
    )
    expect(proc.stdin.write).toHaveBeenLastCalledWith(line)
  })

  it.each([
    ['is disconnected', (s: ReturnType<typeof connect>) => handler('rdp:disconnect')(s.event, s.id)],
    ['exits', (s: ReturnType<typeof connect>) => s.proc.emit('exit', 1)],
  ])('stops asking when the session %s, and never answers it', async (_label, end) => {
    let signal: AbortSignal | undefined
    let decide: (accepted: boolean) => void = () => {}
    ;(verifyRdpCertificate as Mock).mockImplementationOnce((_asked, ended: AbortSignal) => {
      signal = ended
      return new Promise((resolve) => { decide = resolve })
    })
    const session = connect()
    session.proc.stdout.emit('data', certificateMessage(1, 'rdp.example.com', 3389, 'PEM'))
    end(session)
    expect(signal?.aborted).toBe(true)
    decide(true)
    await flush()
    expect(session.proc.stdin.write).toHaveBeenCalledTimes(1) // password only
  })
})

describe('stderr [sidecar] parsing and exit reasons', () => {
  it('prefers the last "error:" detail over informational lines', () => {
    const { proc, id, event } = connect()
    proc.stderr.emit('data', Buffer.from('[sidecar] connecting to host:3389\n'))
    proc.stderr.emit('data', Buffer.from('freerdp noise\n[sidecar] error: Logon failed\n'))
    proc.stderr.emit('data', Buffer.from('[sidecar] disconnecting\n'))
    proc.emit('exit', 1)
    expect(event.sender.send).toHaveBeenCalledWith('rdp:closed', id, 'Logon failed')
  })

  it.each([
    {
      name: 'falls back to the last informational sidecar message on failure',
      stderr: '[sidecar] certificate accepted\n',
      exitCode: 3,
      reason: 'certificate accepted',
    },
    {
      name: 'keeps "error:" with no detail as a plain message, not an error detail',
      stderr: '[sidecar] error:\n',
      exitCode: 1,
      reason: 'error:',
    },
    {
      name: 'ignores empty sidecar lines and reports a generic exit reason',
      stderr: '[sidecar]   \nplain freerdp output\n',
      exitCode: 2,
      reason: 'sidecar exited (2)',
    },
  ])('$name', ({ stderr, exitCode, reason }) => {
    const { proc, id, event } = connect()
    proc.stderr.emit('data', Buffer.from(stderr))
    proc.emit('exit', exitCode)
    expect(event.sender.send).toHaveBeenCalledWith('rdp:closed', id, reason)
  })

  it('sends a null reason on clean exit', () => {
    const { proc, id, event } = connect()
    proc.stderr.emit('data', Buffer.from('[sidecar] error: transient\n'))
    proc.emit('exit', 0)
    expect(event.sender.send).toHaveBeenCalledWith('rdp:closed', id, null)
  })

  it('does not send rdp:closed to a destroyed sender', () => {
    const { proc, event } = connect(VALID_CONFIG, makeEvent(true))
    proc.emit('exit', 1)
    expect(event.sender.send).not.toHaveBeenCalled()
  })

  it('reports spawn errors and removes the session', () => {
    const { proc, id, event } = connect()
    proc.emit('error', new Error('spawn ENOENT'))
    expect(event.sender.send).toHaveBeenCalledWith('rdp:closed', id, 'spawn ENOENT')
    expect(() => handler('rdp:disconnect')(event, id)).toThrow(NotFoundError)
  })
})

describe('rdp:disconnect and session ownership', () => {
  it('validates the session id shape', () => {
    expect(() => handler('rdp:disconnect')(makeEvent(), 42)).toThrow(ValidationError)
  })

  it('throws NotFoundError for unknown sessions', () => {
    expect(() => handler('rdp:disconnect')(makeEvent(), 'nope')).toThrow(NotFoundError)
  })

  it('rejects a disconnect from a different sender', () => {
    const { id } = connect()
    expect(() => handler('rdp:disconnect')(makeEvent(), id)).toThrow(OwnershipError)
  })

  it('kills the sidecar on disconnect and forgets the session', () => {
    const { proc, id, event } = connect()
    handler('rdp:disconnect')(event, id)
    expect(proc.kill).toHaveBeenCalled()
    expect(() => handler('rdp:disconnect')(event, id)).toThrow(NotFoundError)
  })

  it('swallows kill failures during dispose', () => {
    const { proc, id, event } = connect()
    proc.kill.mockImplementation(() => { throw new Error('already dead') })
    expect(() => handler('rdp:disconnect')(event, id)).not.toThrow()
  })

  it('disposeRdpSessionsForSender only kills that sender\'s sessions', () => {
    const mine = makeEvent()
    const a = connect(VALID_CONFIG, mine)
    const b = connect(VALID_CONFIG, mine)
    const other = connect()
    disposeRdpSessionsForSender(mine.sender.id)
    expect(a.proc.kill).toHaveBeenCalled()
    expect(b.proc.kill).toHaveBeenCalled()
    expect(other.proc.kill).not.toHaveBeenCalled()
    handler('rdp:disconnect')(other.event, other.id) // still alive for its own sender
  })
})

describe('isValidInputLine', () => {
  it.each(['rs 200 200 100', 'rs 7680 7680 500', 'mv 0 7680', 'md 5 5 4', 'mw 1 1 -255', 'ks 0', 'kd 255 1', 'uc 0 65535'])(
    'accepts numbers at their limits (%s)',
    (line) => {
      expect(isValidInputLine(line)).toBe(true)
    },
  )

  it.each([
    'rs 199 800 100', 'rs 800 199 100', 'rs 7681 800 100', 'rs -800 600 100', 'rs 800 600 99', 'rs 800 600 501',
    'rs 800 600', 'rs 800 600 100 1', 'mv -1 5', 'mv 7681 5', 'md 5 5 5', 'mw 1 1 256', 'ks 8', 'kd 256 0',
    'kd 30 2', 'uc 2 65', 'uc 1 65536',
  ])('rejects numbers out of range (%s)', (line) => {
    expect(isValidInputLine(line)).toBe(false)
  })

  it('rejects non-strings', () => {
    expect(isValidInputLine(undefined)).toBe(false)
    expect(isValidInputLine(['mv 1 2'])).toBe(false)
  })
})

describe('clipboard encoding', () => {
  it('frames local text as a ct command with its UTF-8 byte length and CRLF line ends', () => {
    expect(encodeClipboardCommand('a\nb\r\nc')!.toString('utf8')).toBe('ct 7\na\r\nb\r\nc')
    expect(encodeClipboardCommand('é€')!.toString('utf8')).toBe('ct 5\né€')
  })

  it('drops NULs, which would cut the text short in the session', () => {
    expect(encodeClipboardCommand('a\0b')!.toString('utf8')).toBe('ct 2\nab')
  })

  it('returns null for empty text and text over the cap', () => {
    expect(encodeClipboardCommand('')).toBeNull()
    expect(encodeClipboardCommand('\0')).toBeNull()
    expect(encodeClipboardCommand('x'.repeat(MAX_CLIPBOARD_BYTES))).not.toBeNull()
    expect(encodeClipboardCommand('x'.repeat(MAX_CLIPBOARD_BYTES + 1))).toBeNull()
    // The cap applies after CRLF expansion.
    expect(encodeClipboardCommand('x'.repeat(MAX_CLIPBOARD_BYTES - 1) + '\n')).toBeNull()
  })

  it('decodes session text as strict UTF-8 with local line ends', () => {
    expect(decodeRemoteClipboard(Buffer.from('a\r\nb'), 'darwin')).toBe('a\nb')
    expect(decodeRemoteClipboard(Buffer.from('a\r\nb'), 'win32')).toBe('a\r\nb')
    expect(decodeRemoteClipboard(Buffer.from([0x61, 0xff, 0x62]), 'linux')).toBeNull()
  })
})

describe('clipboard from the session (NXC1 on stdout)', () => {
  it('writes the text to the local clipboard', () => {
    const { proc, event } = connect()
    proc.stdout.emit('data', clip('hello'))
    expect(clipboard.writeText).toHaveBeenCalledWith('hello')
    expect(event.sender.send).not.toHaveBeenCalled() // the renderer never sees it
  })

  it('buffers a message split across chunks and keeps frames around it', () => {
    const { proc, event } = connect()
    const stream = Buffer.concat([frame(1, 1), clip('split me'), frame(2, 1)])
    proc.stdout.emit('data', stream.subarray(0, 48))
    proc.stdout.emit('data', stream.subarray(48, 56))
    expect(clipboard.writeText).not.toHaveBeenCalled()
    proc.stdout.emit('data', stream.subarray(56))
    expect(clipboard.writeText).toHaveBeenCalledWith('split me')
    expect(event.sender.send).toHaveBeenCalledTimes(2)
  })

  it('drops text that is not valid UTF-8 and carries on', () => {
    const { proc, event } = connect()
    proc.stdout.emit('data', Buffer.concat([clip(Buffer.from([0xc3, 0x28])), frame(1, 1)]))
    expect(clipboard.writeText).not.toHaveBeenCalled()
    expect(event.sender.send).toHaveBeenCalledTimes(1)
  })

})

describe('rdp:clipboard-sync', () => {
  it('writes the local clipboard text to stdin as a ct command', async () => {
    ;(clipboard.readText as Mock).mockResolvedValue('copied')
    const { proc, id, event } = connect()
    onHandler('rdp:clipboard-sync')(event, id)
    await flush()
    expect(proc.stdin.write).toHaveBeenLastCalledWith(Buffer.from('ct 6\ncopied'))
  })

  it('does not read the clipboard for a window that is not focused', async () => {
    ;(clipboard.readText as Mock).mockResolvedValue('secret stuff')
    const { proc, id, event } = connect()
    event.sender.isFocused.mockReturnValue(false)
    onHandler('rdp:clipboard-sync')(event, id)
    await flush()
    expect(clipboard.readText).not.toHaveBeenCalled()
    expect(proc.stdin.write).toHaveBeenCalledTimes(1) // password only
  })

  it('ignores unknown and unowned sessions', async () => {
    ;(clipboard.readText as Mock).mockResolvedValue('x')
    const { proc, id } = connect()
    expect(() => onHandler('rdp:clipboard-sync')(makeEvent(), id)).not.toThrow()
    expect(() => onHandler('rdp:clipboard-sync')(makeEvent(), 42)).not.toThrow()
    await flush()
    expect(proc.stdin.write).toHaveBeenCalledTimes(1)
  })

  it('sends nothing for empty or oversized text', async () => {
    const { proc, id, event } = connect()
    onHandler('rdp:clipboard-sync')(event, id)
    ;(clipboard.readText as Mock).mockResolvedValue('x'.repeat(MAX_CLIPBOARD_BYTES + 1))
    onHandler('rdp:clipboard-sync')(event, id)
    await flush()
    expect(proc.stdin.write).toHaveBeenCalledTimes(1)
  })

  it('does not echo text back to the session it came from, or resend it', async () => {
    const { proc, id, event } = connect()
    proc.stdout.emit('data', clip('from remote'))
    ;(clipboard.readText as Mock).mockResolvedValue('from remote')
    onHandler('rdp:clipboard-sync')(event, id)
    await flush()
    expect(proc.stdin.write).toHaveBeenCalledTimes(1)

    ;(clipboard.readText as Mock).mockResolvedValue('local')
    onHandler('rdp:clipboard-sync')(event, id)
    onHandler('rdp:clipboard-sync')(event, id)
    await flush()
    expect(proc.stdin.write).toHaveBeenCalledTimes(2)
  })

  it('keeps input sent after a sync behind the clipboard text', async () => {
    ;(clipboard.readText as Mock).mockResolvedValue('paste me')
    const { proc, id, event } = connect()
    onHandler('rdp:clipboard-sync')(event, id)
    onHandler('rdp:input')(event, id, 'kd 29 0')
    await flush()
    const writes = proc.stdin.write.mock.calls.map((c) => c[0].toString())
    expect(writes).toEqual(['secret\n', 'ct 8\npaste me', 'kd 29 0\n'])
    // Once the read settles, input goes straight through again.
    onHandler('rdp:input')(event, id, 'ku 29 0')
    expect(proc.stdin.write).toHaveBeenLastCalledWith('ku 29 0\n')
  })

  it('still delivers queued input when the clipboard read fails', async () => {
    ;(clipboard.readText as Mock).mockRejectedValue(new Error('no clipboard'))
    const { proc, id, event } = connect()
    onHandler('rdp:clipboard-sync')(event, id)
    onHandler('rdp:input')(event, id, 'mv 1 2')
    await flush()
    expect(proc.stdin.write).toHaveBeenLastCalledWith('mv 1 2\n')
  })
})
