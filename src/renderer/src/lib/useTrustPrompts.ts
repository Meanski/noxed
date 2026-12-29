import { useEffect, useState } from 'react'
import { useAppStore } from '../store'
import { ipcErrorMessage } from './format'
import { withRequest, withoutRequest } from './requestQueue'

export type TrustDecision = 'trust' | 'once' | 'reject'

/** The window.api part behind one kind of trust question (host keys, RDP certificates). */
interface TrustPromptApi<P> {
  respond: (requestId: string, decision: TrustDecision) => Promise<void>
  onPrompt: (cb: (prompt: P) => void) => () => void
  onDismiss: (cb: (requestId: string) => void) => () => void
}

/**
 * Main asks before trusting an unknown or changed server. Prompts queue (several
 * new servers can be hit at once) and are answered in order. `api` must be stable.
 */
export function useTrustPrompts<P extends { requestId: string }>(
  api: TrustPromptApi<P>,
  failureMessage: string,
): { current: P | null; answer: (decision: TrustDecision) => void } {
  const [queue, setQueue] = useState<P[]>([])
  // Prompts keep queueing while locked but aren't actionable above the lock screen.
  const isLocked = useAppStore((s) => s.isLocked)

  useEffect(() => {
    const offPrompt = api.onPrompt((prompt) => setQueue((q) => [...q, prompt]))
    const offDismiss = api.onDismiss((requestId) => setQueue(withoutRequest(requestId)))
    return () => {
      offPrompt()
      offDismiss()
    }
  }, [api])

  const current = isLocked ? null : (queue[0] ?? null)

  // Removal by id keeps a double click (or Escape racing a click) from
  // consuming the next queued prompt; main ignores the duplicate answer.
  const answer = (decision: TrustDecision): void => {
    if (!current) return
    setQueue(withoutRequest(current.requestId))
    api.respond(current.requestId, decision).catch((err: unknown) => {
      useAppStore.getState().addNotification({ type: 'error', message: ipcErrorMessage(err, failureMessage) })
      // Main still holds the request (e.g. it refused "trust" because the app
      // just auto-locked), so bring the prompt back to retry or reject.
      setQueue(withRequest(current))
    })
  }

  return { current, answer }
}
