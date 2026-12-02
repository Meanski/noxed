import { BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { toMessage } from './errors'

/** How a shown (or queued) prompt ended. Anything but an answer means the user never decided. */
export type PromptOutcome<R> = { answered: true; value: R } | { answered: false; reason: 'timeout' | 'dismissed' }

export interface AskHooks {
  /** Called once the prompt is on screen, with a way to withdraw it. */
  onOpen?: (cancel: () => void) => void
  /** Checked before a queued prompt is shown; true skips it as dismissed. */
  cancelled?: () => boolean
}

interface PendingPrompt<P, R> {
  webContentsId: number
  prompt: P
  settle: (outcome: PromptOutcome<R>) => void
}

interface QueuedAsk<P, R> {
  prompt: P
  hooks: AskHooks
  resolve: (outcome: PromptOutcome<R>) => void
}

export interface PromptQueueOptions {
  /** Main → renderer channel carrying `{ ...prompt, requestId }`. */
  promptChannel: string
  /** Main → renderer channel carrying the requestId of a withdrawn prompt. */
  dismissChannel: string
  /** An unanswered prompt ends as a timeout rather than holding its caller forever. */
  timeoutMs: number
  /** Tag for the rare log line when a window can't be reached. */
  logTag: string
}

export interface PromptQueue<P, R> {
  ask: (prompt: P, hooks?: AskHooks) => Promise<PromptOutcome<R>>
  /**
   * The open prompt `requestId`, if it was shown to window `senderId`.
   * Only the window that was asked may answer; callers ignore anything else.
   */
  pendingFor: (senderId: number, requestId: string) => { prompt: P; answer: (value: R) => void } | undefined
}

function promptTarget(): Electron.WebContents | null {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  return win && !win.isDestroyed() ? win.webContents : null
}

/**
 * Questions main puts to the user in a renderer dialog. The renderer shows one
 * prompt at a time, so main presents them one at a time too: each prompt's
 * timeout only starts once it's actually on screen (the runner can hit dozens
 * of hosts at once).
 */
export function createPromptQueue<P extends object, R>({ promptChannel, dismissChannel, timeoutMs, logTag }: PromptQueueOptions): PromptQueue<P, R> {
  const pending = new Map<string, PendingPrompt<P, R>>()
  const queue: QueuedAsk<P, R>[] = []
  let presenting = false

  // webContents.send throws if the renderer crashed or is going away; that must
  // never stop a prompt settling or the queue advancing.
  const safeSend = (target: Electron.WebContents, channel: string, payload: unknown): boolean => {
    if (target.isDestroyed()) return false
    try {
      target.send(channel, payload)
      return true
    } catch (err) {
      console.error(`[${logTag}] could not send ${channel}: ${toMessage(err)}`)
      return false
    }
  }

  const present = (prompt: P, onOpen?: (cancel: () => void) => void): Promise<PromptOutcome<R>> => {
    const target = promptTarget()
    if (!target) return Promise.resolve({ answered: false, reason: 'dismissed' })
    const requestId = randomUUID()
    return new Promise((resolve) => {
      // Every exit path (answer, timeout, window closed) goes through settle so
      // the timer and the destroyed listener are always released.
      const settle = (outcome: PromptOutcome<R>) => {
        pending.delete(requestId)
        clearTimeout(timer)
        target.removeListener('destroyed', onDestroyed)
        resolve(outcome)
      }
      const onDestroyed = () => settle({ answered: false, reason: 'dismissed' })
      const timer = setTimeout(() => {
        safeSend(target, dismissChannel, requestId)
        settle({ answered: false, reason: 'timeout' })
      }, timeoutMs)
      target.once('destroyed', onDestroyed)
      pending.set(requestId, { webContentsId: target.id, prompt, settle })
      if (!safeSend(target, promptChannel, { ...prompt, requestId })) {
        settle({ answered: false, reason: 'dismissed' })
        return
      }
      onOpen?.(() => {
        if (!pending.has(requestId)) return
        safeSend(target, dismissChannel, requestId)
        settle({ answered: false, reason: 'dismissed' })
      })
    })
  }

  const presentNext = (): void => {
    if (presenting) return
    const next = queue.shift()
    if (!next) return
    if (next.hooks.cancelled?.()) {
      next.resolve({ answered: false, reason: 'dismissed' })
      presentNext()
      return
    }
    presenting = true
    // A throw while presenting (e.g. no usable window) counts as dismissed and
    // must not stall the queue.
    const attempt = async (): Promise<PromptOutcome<R>> => present(next.prompt, next.hooks.onOpen)
    attempt()
      .catch((): PromptOutcome<R> => ({ answered: false, reason: 'dismissed' }))
      .then((outcome) => {
        presenting = false
        next.resolve(outcome)
        presentNext()
      })
  }

  return {
    ask: (prompt, hooks = {}) => new Promise((resolve) => {
      queue.push({ prompt, hooks, resolve })
      presentNext()
    }),
    pendingFor: (senderId, requestId) => {
      const entry = pending.get(requestId)
      if (entry?.webContentsId !== senderId) return undefined
      return { prompt: entry.prompt, answer: (value: R) => entry.settle({ answered: true, value }) }
    },
  }
}
