import { useEffect } from 'react'
import { useAppStore } from '../store'
import { ipcErrorMessage } from './format'

const ACTIVITY_EVENTS = ['keydown', 'pointerdown', 'wheel'] as const

// Well under the shortest auto-lock timeout (5 minutes), so reports stay
// cheap without the countdown drifting far from the real last input.
export const ACTIVITY_REPORT_INTERVAL_MS = 15_000

/** Tells the main process the app is in use, so auto-lock counts from the last input. */
export function useAutoLockActivity(isLocked: boolean): void {
  useEffect(() => {
    if (isLocked) return
    let lastReport = 0
    let trailing: ReturnType<typeof setTimeout> | null = null
    let failureShown = false

    const report = () => {
      lastReport = Date.now()
      window.api.auth.activity().catch((err: unknown) => {
        // Reports repeat for as long as the app is used; say it once.
        if (failureShown) return
        failureShown = true
        useAppStore.getState().addNotification({
          type: 'warning',
          message: `noxed may lock while in use: ${ipcErrorMessage(err, 'activity could not be reported')}`,
        })
      })
    }

    // Input inside the interval is reported when the interval ends, so the
    // countdown still restarts for the last input before the user goes idle.
    const onActivity = () => {
      const wait = ACTIVITY_REPORT_INTERVAL_MS - (Date.now() - lastReport)
      if (wait <= 0) {
        report()
        return
      }
      trailing ??= setTimeout(() => {
        trailing = null
        report()
      }, wait)
    }

    // Capture phase: the terminal stops propagation of the keys it handles.
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { capture: true, passive: true })
    return () => {
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity, { capture: true })
      if (trailing) clearTimeout(trailing)
    }
  }, [isLocked])
}
