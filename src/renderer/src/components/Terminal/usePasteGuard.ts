import { useCallback, useRef, useState, type RefObject } from 'react'
import type { Terminal } from '@xterm/xterm'
import type { TerminalBehavior } from './terminalSettings'
import { isRightClickPaste } from './terminalPasteKey'

/**
 * A paste runs line by line in a shell unless the shell has turned on
 * bracketed paste (then pasted newlines don't execute until Enter), so only
 * line-break-containing pastes into a non-bracketed shell need confirming.
 */
export function needsPasteConfirmation(text: string, bracketedPasteMode: boolean): boolean {
  return !bracketedPasteMode && /[\r\n]/.test(text)
}

export interface PendingPaste {
  text: string
  term: Terminal
}

// Intercepts paste on an xterm before xterm handles it, holding multi-line
// pastes for confirmation. A capture listener on the terminal element runs
// ahead of xterm's own handler on its hidden textarea. On Windows a right
// click pastes too, as in Windows Terminal, through the same confirmation.
export function usePasteGuard(behavior: RefObject<TerminalBehavior>) {
  const [pending, setPending] = useState<PendingPaste | null>(null)
  // The ref is the source of truth for acting on a paste, so a double click
  // can't paste twice before the state update lands.
  const pendingRef = useRef<PendingPaste | null>(null)
  const hold = (p: PendingPaste | null) => {
    pendingRef.current = p
    setPending(p)
  }

  const attach = useCallback((term: Terminal): (() => void) => {
    const el = term.element
    if (!el) return () => {}
    let attached = true
    const mustConfirm = (text: string) =>
      Boolean(behavior.current?.confirmMultilinePaste) && needsPasteConfirmation(text, term.modes.bracketedPasteMode)
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (!mustConfirm(text)) return
      e.preventDefault()
      e.stopPropagation()
      hold({ text, term })
    }
    const onRightClick = (e: MouseEvent) => {
      if (!isRightClickPaste(window.api.platform, term.modes.mouseTrackingMode)) return
      e.preventDefault()
      e.stopPropagation()
      navigator.clipboard.readText().then((text) => {
        if (!attached || !text) return
        if (mustConfirm(text)) {
          hold({ text, term })
          return
        }
        term.paste(text)
        term.focus()
      }).catch((err: any) => {
        console.error('[terminal] right-click paste failed:', err?.message ?? err)
      })
    }
    el.addEventListener('paste', onPaste, true)
    el.addEventListener('contextmenu', onRightClick, true)
    return () => {
      attached = false
      el.removeEventListener('paste', onPaste, true)
      el.removeEventListener('contextmenu', onRightClick, true)
    }
  }, [behavior])

  const confirm = useCallback(() => {
    const p = pendingRef.current
    hold(null)
    if (!p) return
    p.term.paste(p.text)
    p.term.focus()
  }, [])

  const cancel = useCallback(() => {
    const p = pendingRef.current
    hold(null)
    p?.term.focus()
  }, [])

  return { pending, attach, confirm, cancel }
}
