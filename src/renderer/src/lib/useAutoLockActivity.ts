import { useEffect } from 'react'

const ACTIVITY_EVENTS = ['keydown', 'pointerdown', 'wheel'] as const

// Well under the shortest auto-lock timeout (5 minutes), so a throttled-away
// report can't let the app lock while it's in use.
export const ACTIVITY_REPORT_INTERVAL_MS = 15_000

/** Tells the main process the app is in use, so auto-lock counts from the last input. */
export function useAutoLockActivity(isLocked: boolean): void {
  useEffect(() => {
    if (isLocked) return
    let lastReport = 0
    const report = () => {
      const now = Date.now()
      if (now - lastReport < ACTIVITY_REPORT_INTERVAL_MS) return
      lastReport = now
      window.api.auth.activity().catch((err: unknown) => {
        console.error('[auto-lock] activity report failed:', err)
      })
    }
    // Capture phase: the terminal stops propagation of the keys it handles.
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, report, { capture: true, passive: true })
    return () => {
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, report, { capture: true })
    }
  }, [isLocked])
}
