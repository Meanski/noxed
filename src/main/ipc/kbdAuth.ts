import { ipcMain } from 'electron'
import type { Client, KeyboardInteractiveCallback, Prompt } from 'ssh2'
import { AuthCancelledError, AuthError, AuthRejectedError, ValidationError, toMessage } from './errors'
import { isUnlocked } from './keychain'
import { createPromptQueue } from './promptQueue'
import { pauseHandshakeTimer } from './hostKeys'
import { isUuid } from './security'

// Matches OpenSSH's LoginGraceTime default: the server gives up around then anyway.
export const KBD_PROMPT_TIMEOUT_MS = 120_000
/** Prompts in one round; more than this is refused unanswered. */
export const MAX_KBD_PROMPTS = 8
/** Rounds the user is asked to answer on one connection (password, then code, ...). */
export const MAX_KBD_ROUNDS = 5
export const MAX_KBD_NAME_LENGTH = 100
export const MAX_KBD_INSTRUCTIONS_LENGTH = 1000
export const MAX_KBD_PROMPT_LENGTH = 200
const MAX_ANSWER_BYTES = 1024

export interface KbdPromptField {
  prompt: string
  /** False for a secret (the input is masked). */
  echo: boolean
}

/** What the renderer is shown. Every string from the server has been through sanitizeServerText. */
export interface KeyboardAuthPrompt {
  /** The saved connection's name, or the host for quick connect. */
  connection: string
  host: string
  port: number
  username: string
  name: string
  instructions: string
  prompts: KbdPromptField[]
}

export interface KbdTarget {
  host: string
  port: number
  username: string
  password?: string
  label?: string
}

// C0/C1 controls, DEL, and bidi overrides/isolates, which can make a prompt
// read differently from what it says.
const UNSAFE_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

/**
 * Prompt text comes from the server and is untrusted: control characters are
 * replaced with spaces, newlines kept only where `multiline`, and the result
 * capped at `maxLength` characters.
 */
export function sanitizeServerText(raw: unknown, maxLength: number, multiline = false): string {
  if (typeof raw !== 'string') return ''
  let text = raw.replaceAll(/\r\n?/g, '\n').replaceAll(UNSAFE_CHARS, ' ')
  text = multiline ? text.replaceAll(/\n{3,}/g, '\n\n') : text.replaceAll('\n', ' ')
  text = text.trim()
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text
}

/** A hidden prompt asking for a password, the only kind the saved password may answer. */
export function isPasswordPrompt(prompt: unknown): boolean {
  if (!prompt || typeof prompt !== 'object') return false
  const { prompt: text, echo } = prompt as { prompt?: unknown; echo?: unknown }
  return echo !== true && typeof text === 'string' && /password/i.test(text)
}

function toField(prompt: unknown): KbdPromptField {
  const { prompt: text, echo } = (prompt ?? {}) as { prompt?: unknown; echo?: unknown }
  return { prompt: sanitizeServerText(text, MAX_KBD_PROMPT_LENGTH), echo: echo === true }
}

const queue = createPromptQueue<KeyboardAuthPrompt, string[] | null>({
  promptChannel: 'kbdauth:prompt',
  dismissChannel: 'kbdauth:dismiss',
  timeoutMs: KBD_PROMPT_TIMEOUT_MS,
  logTag: 'kbdauth',
})

type Fail = (err: AuthError) => void

/** ssh2's 'keyboard-interactive' listener. Prompts are typed loosely: they come off the wire. */
export type KeyboardInteractiveListener = (name: string, instructions: string, lang: string, prompts: Prompt[] | unknown[], finish: KeyboardInteractiveCallback) => void

/**
 * Shows the user one round of prompts and passes their answers to `finish`.
 * The prompt is withdrawn if the connection goes away first, and the
 * handshake timer is paused while it's open.
 */
async function askUser(client: Client, prompt: KeyboardAuthPrompt, finish: (answers: string[]) => void, fail: Fail): Promise<void> {
  let gone = false
  let withdraw: (() => void) | undefined
  const onGone = () => {
    gone = true
    withdraw?.()
  }
  client.once('close', onGone)
  client.once('error', onGone)
  const resume = pauseHandshakeTimer(client)
  try {
    const outcome = await queue.ask(prompt, { onOpen: (cancel) => { withdraw = cancel }, cancelled: () => gone })
    if (gone) return
    if (!outcome.answered) {
      fail(new AuthCancelledError(outcome.reason === 'timeout'
        ? `No answer to ${prompt.connection}'s login prompt within ${KBD_PROMPT_TIMEOUT_MS / 1000}s, so the login was cancelled`
        : `The login prompt for ${prompt.connection} was closed, so the login was cancelled`))
    } else if (outcome.value === null) {
      fail(new AuthCancelledError(`Login to ${prompt.connection} cancelled`))
    } else {
      finish(outcome.value)
    }
  } catch (err) {
    fail(new AuthCancelledError(`Could not show the login prompt for ${prompt.connection}: ${toMessage(err)}`))
  } finally {
    resume()
    client.off('close', onGone)
    client.off('error', onGone)
  }
}

/**
 * A keyboard-interactive listener. Hidden password prompts get the saved
 * password, once per connection: a second request for it means the server
 * refused it, and repeating a wrong password is what ban rules such as
 * fail2ban count. Every other prompt (TOTP, Duo, a password with none saved)
 * is put to the user. Cancelling, timing out or a locked app stops the login
 * without sending anything, and `onFail` gets the reason.
 */
export function answerPromptsWith(client: Client, target: KbdTarget, onFail: Fail): KeyboardInteractiveListener {
  let passwordSent = false
  let rounds = 0
  let failed = false
  const fail: Fail = (err) => {
    if (failed) return
    failed = true
    onFail(err)
  }
  const connection = sanitizeServerText(target.label || target.host, MAX_KBD_NAME_LENGTH)

  return (name, instructions, _lang, prompts, finish) => {
    if (failed) return
    // Servers may send an empty round (e.g. after the last answer); it needs an empty reply.
    if (!Array.isArray(prompts) || prompts.length === 0) return finish([])
    if (prompts.length > MAX_KBD_PROMPTS) {
      return fail(new AuthError(`${connection} asked ${prompts.length} login questions at once, more than noxed will answer`))
    }
    const saved = target.password
    if (saved && passwordSent && prompts.some(isPasswordPrompt)) {
      return fail(new AuthRejectedError(`${connection} asked for the password again, so the saved password was refused`))
    }
    const answers: Array<string | undefined> = prompts.map((p) => (saved && isPasswordPrompt(p) ? saved : undefined))
    const unanswered = answers.flatMap((a, i) => (a === undefined ? [i] : []))
    if (unanswered.length === 0) {
      passwordSent = true
      return finish(answers as string[])
    }
    if (++rounds > MAX_KBD_ROUNDS) {
      return fail(new AuthError(`${connection} kept asking login questions, so noxed stopped answering`))
    }
    // Answering is a credential path like reading a saved password.
    if (!isUnlocked()) return fail(new AuthError('App is locked — unlock noxed to answer the login prompt'))

    const prompt: KeyboardAuthPrompt = {
      connection,
      host: target.host,
      port: target.port,
      username: target.username,
      name: sanitizeServerText(name, MAX_KBD_NAME_LENGTH),
      instructions: sanitizeServerText(instructions, MAX_KBD_INSTRUCTIONS_LENGTH, true),
      prompts: unanswered.map((i) => toField(prompts[i])),
    }
    void askUser(client, prompt, (typed) => {
      unanswered.forEach((promptIndex, i) => { answers[promptIndex] = typed[i] })
      if (unanswered.length < answers.length) passwordSent = true
      finish(answers as string[])
    }, fail)
  }
}

function validateAnswers(raw: unknown, expected: number): string[] | null {
  if (raw === null) return null
  if (!Array.isArray(raw) || raw.length !== expected) throw new ValidationError('Invalid login prompt answers')
  for (const answer of raw) {
    if (typeof answer !== 'string' || Buffer.byteLength(answer, 'utf8') > MAX_ANSWER_BYTES) {
      throw new ValidationError('Invalid login prompt answer')
    }
  }
  return raw as string[]
}

export function registerKbdAuthHandlers(): void {
  // `answers` is null to cancel. Answers are passed straight to ssh2 and
  // never logged or stored.
  ipcMain.handle('kbdauth:respond', (event, rawRequestId: unknown, rawAnswers: unknown) => {
    if (!isUuid(rawRequestId)) throw new ValidationError('Invalid login prompt response')
    const entry = queue.pendingFor(event.sender.id, rawRequestId)
    if (!entry) return
    const answers = validateAnswers(rawAnswers, entry.prompt.prompts.length)
    // Like trusting a host key, answering waits behind the lock screen; the
    // prompt stays open (until it times out) while locked.
    if (answers !== null && !isUnlocked()) throw new AuthError('Unlock noxed to answer the login prompt')
    entry.answer(answers)
  })
}
