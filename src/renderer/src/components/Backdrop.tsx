import type { CSSProperties, ReactNode } from 'react'

interface BackdropProps {
  onDismiss: () => void
  /** Also dismiss on Escape pressed inside it, for dialogs that don't listen for Escape themselves. */
  dismissOnEscape?: boolean
  className?: string
  style?: CSSProperties
  children: ReactNode
}

// The layer behind a hand-built dialog or overlay. A press on the layer itself
// (not on what it holds) dismisses it; mousedown rather than click, so a text
// selection dragged out of the dialog doesn't close it.
export default function Backdrop({ onDismiss, dismissOnEscape = false, className, style, children }: Readonly<BackdropProps>) {
  return (
    <div
      role="none"
      className={className}
      style={style}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onDismiss() }}
      onKeyDown={dismissOnEscape ? (e) => { if (e.key === 'Escape') onDismiss() } : undefined}
    >
      {children}
    </div>
  )
}
