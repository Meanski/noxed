import { useEffect } from 'react'

interface TerminalShortcutHandlers {
  onToggleDebug: () => void
  onOpenSearch: () => void
}

/** Cmd/Ctrl+Shift+D toggles the debug overlay and Cmd/Ctrl+F opens scrollback search, for the focused terminal only. */
export function useTerminalShortcuts(isKeyTarget: boolean, { onToggleDebug, onOpenSearch }: TerminalShortcutHandlers): void {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!isKeyTarget || !(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== 'd') return
      event.preventDefault()
      onToggleDebug()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [isKeyTarget])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!isKeyTarget || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== 'f') return
      event.preventDefault()
      onOpenSearch()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [isKeyTarget])
}
