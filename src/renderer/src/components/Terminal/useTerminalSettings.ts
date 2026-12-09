import { useEffect, useState, RefObject } from 'react'
import type { Terminal } from '@xterm/xterm'
import { useAppStore } from '../../store'
import { ipcErrorMessage } from '../../lib/format'
import {
  applyTerminalFont, applyTerminalSettings, loadTerminalFont, readTerminalSettings, resolveTerminalTheme,
  TerminalBehavior,
} from './terminalSettings'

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
    // Loads overlap when settings change quickly and can finish out of
    // order; only the newest may touch the terminal.
    let generation = 0
    const apply = async () => {
      const mine = ++generation
      const current = () => (!disposed && mine === generation ? termRef.current : null)
      try {
        const settings = await readTerminalSettings()
        const term = current()
        if (!term) return
        applyTerminalSettings(term, settings)
        behavior.current = settings.behavior
        setBackground(settings.theme.background)
        await loadTerminalFont(settings)
        const termForFont = current()
        if (!termForFont) return
        applyTerminalFont(termForFont, settings)
        refit()
      } catch (err) {
        if (disposed) return
        useAppStore.getState().addNotification({ type: 'error', message: ipcErrorMessage(err, 'Could not read the terminal settings') })
      }
    }
    window.addEventListener('noxed:settings-changed', apply)
    apply()
    return () => {
      disposed = true
      window.removeEventListener('noxed:settings-changed', apply)
    }
  }, [])

  return background
}
