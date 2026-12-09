import { useEffect, useState, RefObject } from 'react'
import type { Terminal } from '@xterm/xterm'
import { applyTerminalSettings, loadTerminalSettings, resolveTerminalTheme, TerminalBehavior } from './terminalSettings'

/**
 * Keeps a live terminal in step with the Terminal settings, now and whenever
 * they change. Returns the theme's background so the frame around the
 * terminal can match it. Call after the effect that creates the terminal.
 */
export function useTerminalSettings(
  termRef: RefObject<Terminal | null>,
  behavior: { current: TerminalBehavior },
  refit: () => void,
): string {
  const [background, setBackground] = useState(resolveTerminalTheme('noxed Dark').background)

  useEffect(() => {
    let disposed = false
    const apply = () => {
      loadTerminalSettings().then((settings) => {
        const term = termRef.current
        if (disposed || !term) return
        applyTerminalSettings(term, settings)
        behavior.current = settings.behavior
        setBackground(settings.theme.background)
        refit()
      }).catch((err: unknown) => {
        console.error('[terminal] settings read failed:', err)
      })
    }
    apply()
    window.addEventListener('noxed:settings-changed', apply)
    return () => {
      disposed = true
      window.removeEventListener('noxed:settings-changed', apply)
    }
  }, [])

  return background
}
