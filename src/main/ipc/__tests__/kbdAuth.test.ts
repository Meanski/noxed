import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const sent: Array<[string, unknown]> = []
const webContents = Object.assign(new EventEmitter(), {
  id: 7,
  isDestroyed: () => false,
  send: (channel: string, payload: unknown) => sent.push([channel, payload]),
})
let windows: Array<{ isDestroyed: () => boolean; webContents: typeof webContents }> = []

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => handlers.set(ch, fn)) },
  BrowserWindow: {
    getFocusedWindow: () => null,
    getAllWindows: () => windows,
  },
}))
const unlocked = vi.hoisted(() => ({ value: true }))
vi.mock('../keychain', () => ({ isUnlocked: () => unlocked.value }))
const handshake = vi.hoisted(() => ({ paused: 0, resumed: 0 }))
vi.mock('../hostKeys', () => ({
  pauseHandshakeTimer: () => {
    handshake.paused++
    return () => { handshake.resumed++ }
  },
}))

import type { Client } from 'ssh2'
import {
  answerPromptsWith,
  isPasswordPrompt,
  registerKbdAuthHandlers,
  sanitizeServerText,
  KBD_PROMPT_TIMEOUT_MS,
  MAX_KBD_INSTRUCTIONS_LENGTH,
  MAX_KBD_PROMPT_LENGTH,
  MAX_KBD_PROMPTS,
  MAX_KBD_ROUNDS,
  type KbdTarget,
  type KeyboardAuthPrompt,
} from '../kbdAuth'
import { AuthCancelledError, AuthError, AuthRejectedError, ValidationError } from '../errors'

const sender = { sender: { id: 7 } }
const TARGET: KbdTarget = { host: 'bastion.example.com', port: 22, username: 'deploy', label: 'Bastion' }

type Shown = KeyboardAuthPrompt & { requestId: string }

function shownPrompts(): Shown[] {
  return sent.filter(([ch]) => ch === 'kbdauth:prompt').map(([, p]) => p as Shown)
}
const lastShown = (): Shown => shownPrompts().at(-1) as Shown

const flush = () => new Promise((r) => setImmediate(r))

function respond(answers: unknown, requestId = lastShown().requestId, event: unknown = sender) {
  return handlers.get('kbdauth:respond')!(event, requestId, answers)
}

/** One login: a fake ssh2 client, the listener under test, and what it reported. */
function login(target: KbdTarget = TARGET) {
  const client = new EventEmitter() as EventEmitter & Client
  const onFail = vi.fn()
  const listener = answerPromptsWith(client, target, onFail)
  const round = (prompts: unknown[], name = '', instructions = '') => {
    const finish = vi.fn()
    listener(name, instructions, '', prompts, finish)
    return finish
  }
  return { client, onFail, round }
}

registerKbdAuthHandlers()

beforeEach(() => {
  sent.length = 0
  windows = [{ isDestroyed: () => false, webContents }]
  unlocked.value = true
  handshake.paused = 0
  handshake.resumed = 0
})

afterEach(() => {
  vi.useRealTimers()
})

describe('sanitizeServerText', () => {
  it('replaces control characters and escape sequences with spaces', () => {
    expect(sanitizeServerText('Code:\x1b[2J\x07', 50)).toBe('Code: [2J')
    expect(sanitizeServerText('a\u0000b\u009bc', 50)).toBe('a b c')
  })

  it('removes bidi overrides that could disguise a prompt', () => {
    expect(sanitizeServerText('pass\u202eword', 50)).toBe('pass word')
    expect(sanitizeServerText('x⁦y⁩', 50)).toBe('x y')
  })

  it('keeps newlines only where multiline, collapsing long runs', () => {
    expect(sanitizeServerText('line 1\r\nline 2', 50)).toBe('line 1 line 2')
    expect(sanitizeServerText('line 1\r\nline 2\n\n\n\nline 3', 50, true)).toBe('line 1\nline 2\n\nline 3')
  })

  it('caps the length', () => {
    const text = sanitizeServerText('x'.repeat(500), 20)
    expect(text).toHaveLength(20)
    expect(text.endsWith('…')).toBe(true)
  })

  it('returns an empty string for anything but a string', () => {
    expect(sanitizeServerText(undefined, 10)).toBe('')
    expect(sanitizeServerText({ toString: () => 'x' }, 10)).toBe('')
  })
})

describe('isPasswordPrompt', () => {
  it('matches hidden prompts that mention a password', () => {
    expect(isPasswordPrompt({ prompt: 'Password: ', echo: false })).toBe(true)
    expect(isPasswordPrompt({ prompt: 'password for deploy:' })).toBe(true)
    expect(isPasswordPrompt({ prompt: 'Password: ', echo: true })).toBe(false)
    expect(isPasswordPrompt({ prompt: 'Verification code:', echo: false })).toBe(false)
    expect(isPasswordPrompt(null)).toBe(false)
  })
})

describe('answerPromptsWith', () => {
  it('answers hidden password prompts with the saved password without asking', () => {
    const { round } = login({ ...TARGET, password: 'pw' })
    const finish = round([{ prompt: 'Password:', echo: false }, { prompt: 'Retype password:', echo: false }])
    expect(finish).toHaveBeenCalledWith(['pw', 'pw'])
    expect(shownPrompts()).toHaveLength(0)
  })

  it('replies to an empty round with no answers', () => {
    const { round } = login()
    expect(round([])).toHaveBeenCalledWith([])
  })

  it('asks the user for a verification code and sends their answer', async () => {
    const { round, onFail } = login({ ...TARGET, password: 'pw' })
    const finish = round([{ prompt: 'Verification code: ', echo: false }], 'Google Authenticator', 'Open your app\x1b[31m')
    await flush()
    expect(lastShown()).toMatchObject({
      connection: 'Bastion',
      host: 'bastion.example.com',
      port: 22,
      username: 'deploy',
      name: 'Google Authenticator',
      instructions: 'Open your app [31m',
      prompts: [{ prompt: 'Verification code:', echo: false }],
    })
    // The password never reaches a code prompt, and nothing is sent until the user answers.
    expect(finish).not.toHaveBeenCalled()
    await respond(['123456'])
    await flush()
    expect(finish).toHaveBeenCalledWith(['123456'])
    expect(onFail).not.toHaveBeenCalled()
  })

  it('fills password prompts in a mixed round and asks only for the rest', async () => {
    const { round } = login({ ...TARGET, password: 'pw' })
    const finish = round([{ prompt: 'Password:', echo: false }, { prompt: 'Duo passcode or option (1-3):', echo: true }])
    await flush()
    expect(lastShown().prompts).toEqual([{ prompt: 'Duo passcode or option (1-3):', echo: true }])
    await respond(['1'])
    await flush()
    expect(finish).toHaveBeenCalledWith(['pw', '1'])
  })

  it('asks for the password when none is saved', async () => {
    const { round } = login()
    const finish = round([{ prompt: 'Password:', echo: false }])
    await flush()
    expect(lastShown().prompts).toEqual([{ prompt: 'Password:', echo: false }])
    await respond(['typed'])
    await flush()
    expect(finish).toHaveBeenCalledWith(['typed'])
  })

  it('sends the saved password once: a second request for it stops the login as rejected', () => {
    const { round, onFail } = login({ ...TARGET, password: 'pw' })
    round([{ prompt: 'Password:', echo: false }])
    const again = round([{ prompt: 'Password:', echo: false }])
    expect(again).not.toHaveBeenCalled()
    expect(onFail).toHaveBeenCalledWith(expect.any(AuthRejectedError))
    expect(shownPrompts()).toHaveLength(0)
  })

  it('cancels the login without answering when the user cancels', async () => {
    const { round, onFail } = login()
    const finish = round([{ prompt: 'Code:', echo: false }])
    await flush()
    await respond(null)
    await flush()
    expect(finish).not.toHaveBeenCalled()
    expect(onFail).toHaveBeenCalledTimes(1)
    const err = onFail.mock.calls[0][0]
    expect(err).toBeInstanceOf(AuthCancelledError)
    expect(err).not.toBeInstanceOf(AuthRejectedError)
    expect(err.message).toBe('Login to Bastion cancelled')
  })

  it('cancels the login when the prompt times out, and withdraws it', async () => {
    vi.useFakeTimers()
    const { round, onFail } = login()
    const finish = round([{ prompt: 'Code:', echo: false }])
    await vi.advanceTimersByTimeAsync(0)
    const { requestId } = lastShown()
    await vi.advanceTimersByTimeAsync(KBD_PROMPT_TIMEOUT_MS)
    expect(sent).toContainEqual(['kbdauth:dismiss', requestId])
    expect(finish).not.toHaveBeenCalled()
    expect(onFail).toHaveBeenCalledWith(expect.any(AuthCancelledError))
    expect(onFail.mock.calls[0][0].message).toContain('within 120s')
  })

  it('withdraws the prompt when the connection goes away first', async () => {
    const { client, round, onFail } = login()
    const finish = round([{ prompt: 'Code:', echo: false }])
    await flush()
    const { requestId } = lastShown()
    client.emit('close')
    await flush()
    expect(sent).toContainEqual(['kbdauth:dismiss', requestId])
    expect(finish).not.toHaveBeenCalled()
    // The connection's own error reports the failure.
    expect(onFail).not.toHaveBeenCalled()
    // A late answer for the withdrawn prompt is ignored.
    await respond(['123456'], requestId)
    expect(finish).not.toHaveBeenCalled()
  })

  it('pauses the handshake timer while the prompt is open', async () => {
    const { round } = login()
    round([{ prompt: 'Code:', echo: false }])
    await flush()
    expect(handshake).toEqual({ paused: 1, resumed: 0 })
    await respond(['1'])
    await flush()
    expect(handshake).toEqual({ paused: 1, resumed: 1 })
  })

  it('cancels when there is no window to ask in', async () => {
    windows = []
    const { round, onFail } = login()
    const finish = round([{ prompt: 'Code:', echo: false }])
    await flush()
    expect(finish).not.toHaveBeenCalled()
    expect(onFail).toHaveBeenCalledWith(expect.any(AuthCancelledError))
  })

  it('refuses to ask while noxed is locked', () => {
    unlocked.value = false
    const { round, onFail } = login()
    round([{ prompt: 'Code:', echo: false }])
    expect(shownPrompts()).toHaveLength(0)
    const err = onFail.mock.calls[0][0]
    expect(err).toBeInstanceOf(AuthError)
    expect(err).not.toBeInstanceOf(AuthRejectedError)
  })

  it('refuses a round with too many prompts, unanswered', () => {
    const { round, onFail } = login()
    const finish = round(Array.from({ length: MAX_KBD_PROMPTS + 1 }, () => ({ prompt: 'Q:', echo: true })))
    expect(finish).not.toHaveBeenCalled()
    expect(shownPrompts()).toHaveLength(0)
    expect(onFail.mock.calls[0][0]).not.toBeInstanceOf(AuthRejectedError)
  })

  it('stops after the maximum number of rounds on one connection', async () => {
    const { round, onFail } = login()
    for (let i = 0; i < MAX_KBD_ROUNDS; i++) {
      round([{ prompt: `Q${i}:`, echo: true }])
      await flush()
      await respond(['a'])
      await flush()
    }
    const extra = round([{ prompt: 'More:', echo: true }])
    expect(extra).not.toHaveBeenCalled()
    expect(shownPrompts()).toHaveLength(MAX_KBD_ROUNDS)
    expect(onFail).toHaveBeenCalledWith(expect.any(AuthError))
  })

  it('sanitises and caps server text before it reaches the renderer', async () => {
    const { round } = login()
    round([{ prompt: `${'p'.repeat(1000)}\x1b]0;title\x07`, echo: 'yes' }], 'n\u0000ame', 'i'.repeat(5000))
    await flush()
    const shown = lastShown()
    expect(shown.name).toBe('n ame')
    expect(shown.instructions).toHaveLength(MAX_KBD_INSTRUCTIONS_LENGTH)
    expect(shown.prompts[0].prompt).toHaveLength(MAX_KBD_PROMPT_LENGTH)
    // Only a literal true shows the answer as typed.
    expect(shown.prompts[0].echo).toBe(false)
    await respond(null)
  })

  it('ignores rounds after the login has failed', () => {
    unlocked.value = false
    const { round, onFail } = login()
    round([{ prompt: 'Code:', echo: false }])
    const later = round([{ prompt: 'Code:', echo: false }])
    expect(later).not.toHaveBeenCalled()
    expect(onFail).toHaveBeenCalledTimes(1)
  })
})

describe('kbdauth:respond', () => {
  async function openPrompt(prompts: unknown[] = [{ prompt: 'Code:', echo: false }]) {
    const session = login()
    const finish = session.round(prompts)
    await flush()
    return { ...session, finish }
  }

  it('rejects malformed request ids and answers', async () => {
    const { finish } = await openPrompt([{ prompt: 'A:', echo: true }, { prompt: 'B:', echo: true }])
    expect(() => respond(['x', 'y'], 'not-a-uuid')).toThrow(ValidationError)
    expect(() => respond(['only one'])).toThrow(ValidationError)
    expect(() => respond(['x', 42])).toThrow(ValidationError)
    expect(() => respond('x')).toThrow(ValidationError)
    expect(() => respond(['x', 'y'.repeat(2000)])).toThrow(ValidationError)
    expect(finish).not.toHaveBeenCalled()
    await respond(null)
  })

  it('ignores answers from a window that was not asked', async () => {
    const { finish } = await openPrompt()
    await respond(['123'], lastShown().requestId, { sender: { id: 99 } })
    await flush()
    expect(finish).not.toHaveBeenCalled()
    await respond(null)
  })

  it('keeps the prompt open while locked, but still lets the user cancel', async () => {
    const { finish, onFail } = await openPrompt()
    unlocked.value = false
    expect(() => respond(['123'])).toThrow(AuthError)
    await flush()
    expect(finish).not.toHaveBeenCalled()
    await respond(null)
    await flush()
    expect(onFail).toHaveBeenCalledWith(expect.any(AuthCancelledError))
  })
})
