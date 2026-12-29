import { useEffect, useMemo, useRef, useState } from 'react'
import type { Tab } from '../../store'
import { useAppStore } from '../../store'
import { useDevicePixelRatio } from '../../lib/useDevicePixelRatio'
import { useElementSize } from '../../lib/useElementSize'
import { CursorCache, cursorStyle, type CursorLook } from './rdpCursor'
import { FramePainter } from './framePainter'
import { RdpInput } from './rdpInput'
import { desktopSizeFor, displaySize, FALLBACK_DESKTOP, scaleFactorFor, type Size } from './rdpLayout'

// Interactive RDP desktop: the FreeRDP sidecar streams RGBA frames over IPC and
// framePainter.ts blits them to a canvas; rdpInput.ts translates mouse and
// keyboard events to the sidecar's stdin input grammar (see sidecar.c). The
// session follows the pane's size and the display's scale (Display Control) and
// the canvas is scaled to fit whenever it doesn't. Clipboard text syncs both
// ways: main writes what is copied in the session to the local clipboard, and
// we ask main to offer the local clipboard to the session on focus and paste.

type Status = 'connecting' | 'connected' | 'error' | 'closed'

// Wait for the pane to settle before asking the server to re-layout its
// desktop; each resize re-activates the session.
const RESIZE_DEBOUNCE_MS = 300

export default function RdpView({ tab }: Readonly<{ tab: Tab }>) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  // Keystrokes are captured by a visually hidden textarea (the same trick
  // xterm.js uses) so the focus target is a real interactive element.
  const keyInputRef = useRef<HTMLTextAreaElement>(null)
  const controlButtonRef = useRef<HTMLButtonElement>(null)
  // Current live session id, mirrored from the connect effect so the DOM event
  // handlers (outside the effect) can address the sidecar.
  const rdpIdRef = useRef<string | null>(null)
  // The scale last asked for; unlike the size, no frame reports it back.
  const scaleRef = useRef(0)
  const sessions = useAppStore((s) => s.sessions)
  const [status, setStatus] = useState<Status>('connecting')
  const [message, setMessage] = useState<string>('')
  const [capturing, setCapturing] = useState(false)
  const [cursor, setCursor] = useState<CursorLook>('default')
  // The remote desktop size, mirrored from the canvas backing store so the
  // fit-to-pane style re-renders when a resize lands.
  const [desktop, setDesktop] = useState<Size | null>(null)
  const pane = useElementSize(containerRef)
  const devicePixelRatio = useDevicePixelRatio()

  const send = (line: string): void => {
    const id = rdpIdRef.current
    if (id) window.api.rdp.sendInput(id, line)
  }
  const [input] = useState(() => new RdpInput(send, window.api.platform === 'darwin'))

  useEffect(() => {
    const session = sessions.find((s) => s.id === tab.sessionId)
    if (!session) {
      setStatus('error')
      setMessage('No connection associated with this tab')
      return
    }

    let rdpId: string | null = null
    let disposed = false
    const cursors = new CursorCache()
    const painter = new FramePainter(
      () => canvasRef.current,
      (lastSeq, size) => {
        if (rdpId) window.api.rdp.ackFrame(rdpId, lastSeq)
        setDesktop((d) => (d?.width === size.width && d.height === size.height ? d : size))
        setStatus((s) => (s === 'connecting' ? 'connected' : s))
      },
    )

    const offFns = [
      window.api.rdp.onFrame((id, frame) => {
        if (id === rdpId) painter.push(frame)
      }),
      window.api.rdp.onCursor((id, shape) => {
        if (id === rdpId) setCursor(cursors.resolve(shape))
      }),
      window.api.rdp.onScaleUnsupported((id) => {
        if (id !== rdpId) return
        useAppStore.getState().addNotification({
          type: 'info',
          message: `${session.host} can't enlarge its text for this display. noxed will use a lower resolution the next time you connect, so it's easier to read.`,
        })
      }),
      window.api.rdp.onClose((id, error) => {
        if (id !== rdpId) return
        setStatus(error ? 'error' : 'closed')
        if (error) setMessage(error)
      }),
    ]

    ;(async () => {
      try {
        const { password } = await window.api.sessions.getCredentials(session.id)
        if (disposed) return
        if (!password) {
          // The sidecar can't prompt; an empty password would just fail NLA
          // with a confusing "sign-in failed". Say what's actually wrong.
          setStatus('error')
          setMessage('No password saved for this connection. Edit it and add one.')
          return
        }
        const rect = containerRef.current?.getBoundingClientRect()
        const size = (rect && desktopSizeFor(rect.width, rect.height, window.devicePixelRatio)) ?? FALLBACK_DESKTOP
        const scale = scaleFactorFor(window.devicePixelRatio)
        const id = await window.api.rdp.connect({
          host: session.host,
          // RDP connections store 3389; fall back for non-RDP hosts opened ad hoc.
          port: session.port || 3389,
          username: session.username,
          password,
          width: size.width,
          height: size.height,
          scale,
        })
        if (disposed) {
          // Component was unmounted while connect was in progress
          window.api.rdp.disconnect(id).catch(() => {})
        } else {
          rdpId = id
          rdpIdRef.current = id
          scaleRef.current = scale
        }
      } catch (err) {
        if (!disposed) {
          setStatus('error')
          setMessage(err instanceof Error ? err.message : String(err))
        }
      }
    })()

    return () => {
      disposed = true
      rdpIdRef.current = null
      input.dispose()
      painter.dispose()
      offFns.forEach((off) => off())
      if (rdpId) window.api.rdp.disconnect(rdpId).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.sessionId])

  // Follow the pane and the display it is on: once they have been still for
  // RESIZE_DEBOUNCE_MS, ask the session for a matching desktop. Servers without
  // Display Control ignore this, and the canvas keeps scaling to fit instead.
  useEffect(() => {
    if (status !== 'connected') return
    const target = desktopSizeFor(pane.width, pane.height, devicePixelRatio)
    if (!target) return // hidden tab: keep the current desktop
    const scale = scaleFactorFor(devicePixelRatio)
    const timer = setTimeout(() => {
      const canvas = canvasRef.current
      const sized = canvas?.width === target.width && canvas.height === target.height
      if (sized && scaleRef.current === scale) return
      scaleRef.current = scale
      send(`rs ${target.width} ${target.height} ${scale}`)
    }, RESIZE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [pane.width, pane.height, devicePixelRatio, status])

  // Switching tabs hides the pane without a blur event, so let go of the
  // keyboard here; a hidden session must not keep keys pressed or take typing.
  const hidden = pane.width === 0
  useEffect(() => {
    if (!hidden) return
    input.releaseAll()
    keyInputRef.current?.blur()
  }, [hidden, input])

  const syncClipboard = (): void => {
    const id = rdpIdRef.current
    if (id) window.api.rdp.syncClipboard(id)
  }

  // A local paste — Cmd+V (Cmd shortcuts stay local) or the Edit menu. Offer
  // the local text first, so the session pastes that text.
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    e.preventDefault()
    syncClipboard()
    input.paste()
  }

  // Map a mouse event to desktop pixel coordinates. The canvas backing store is
  // the RDP desktop size; its on-screen rect is letterboxed/scaled by CSS, so we
  // rescale by the ratio and clamp into range.
  const toDesktop = (e: React.MouseEvent): [number, number] | null => {
    const canvas = canvasRef.current
    if (!canvas?.width || !canvas.height) return null
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * canvas.width)
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * canvas.height)
    return [
      Math.min(canvas.width - 1, Math.max(0, x)),
      Math.min(canvas.height - 1, Math.max(0, y)),
    ]
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    const at = toDesktop(e)
    if (at) input.pointerMove(at, e.buttons)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    keyInputRef.current?.focus() // so keyboard events land on this pane
    // Capture so the matching button-up still reaches us when the pointer is
    // released outside the canvas; otherwise the remote button stays held.
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const at = toDesktop(e)
    if (!at) return
    input.syncModifiers(e)
    input.pointerButtons(at, e.buttons)
  }

  const onPointerUp = (e: React.PointerEvent): void => {
    const at = toDesktop(e)
    if (at) input.pointerButtons(at, e.buttons)
    else input.releaseButtons()
  }

  const onWheel = (e: React.WheelEvent): void => {
    const at = toDesktop(e)
    if (at) input.scroll(at, e.deltaY, e.deltaMode)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // Ctrl+Alt+Home hands the keyboard back to noxed (the same chord Microsoft's
    // Remote Desktop client uses), since Tab and Esc belong to the remote.
    if (e.ctrlKey && e.altKey && e.code === 'Home') {
      e.preventDefault()
      e.currentTarget.blur()
      controlButtonRef.current?.focus()
      return
    }
    // Let Cmd-shortcuts stay local (Cmd+Q/W/Tab, etc.) rather than swallowing
    // them into the remote — Ctrl-based combos still reach Windows normally.
    if (e.metaKey) {
      input.releaseTypedKeys()
      return
    }
    if (input.keyDown(e)) e.preventDefault()
  }

  const fitted = desktop && displaySize(pane, desktop, devicePixelRatio)
  const density = desktop && fitted ? desktop.width / fitted.width : devicePixelRatio
  const cursorCss = useMemo(() => cursorStyle(cursor, density), [cursor, density])

  return (
    <div
      ref={containerRef}
      className="relative flex flex-col h-full w-full items-center justify-center overflow-hidden"
      style={{ background: '#000', boxShadow: capturing ? 'inset 0 0 0 2px var(--nox-active-t)' : undefined }}
    >
      {/* Skip-link style entry point for keyboard users; the capture textarea
          itself stays out of the tab order so Tab can't trap focus in it. */}
      {status === 'connected' && (
        <button
          ref={controlButtonRef}
          type="button"
          onClick={() => keyInputRef.current?.focus()}
          className="absolute left-2 top-2 z-10 px-3 py-1.5 rounded-md text-[12px] opacity-0 focus:opacity-100 pointer-events-none focus:pointer-events-auto"
          style={{ background: 'var(--nox-shell)', color: 'var(--nox-text)', border: '1px solid var(--nox-border)' }}
        >
          Control remote desktop · Ctrl+Alt+Home releases
        </button>
      )}
      <textarea
        ref={keyInputRef}
        tabIndex={-1}
        aria-label="Remote desktop keyboard input"
        onKeyDown={onKeyDown}
        onKeyUp={(e) => {
          if (input.keyUp(e)) e.preventDefault()
        }}
        onFocus={() => {
          setCapturing(true)
          input.resume()
          syncClipboard()
        }}
        onBlur={() => {
          input.releaseAll()
          setCapturing(false)
        }}
        onPaste={onPaste}
        autoComplete="off"
        spellCheck={false}
        className="absolute left-0 top-0 w-px h-px opacity-0 resize-none pointer-events-none"
      />
      {status !== 'connected' && (
        <div className="text-center px-6">
          <p
            className="font-['Plus_Jakarta_Sans'] font-semibold text-[14px] mb-1"
            style={{ color: 'var(--nox-text)' }}
          >
            {status === 'connecting' && 'Connecting to RDP host…'}
            {status === 'error' && 'RDP connection failed'}
            {status === 'closed' && 'RDP session ended'}
          </p>
          {message && (
            <p className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>
              {message}
            </p>
          )}
        </div>
      )}
      <canvas
        ref={canvasRef}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => input.releaseButtons()}
        // The default action would move focus off the keyboard input again.
        onMouseDown={(e) => e.preventDefault()}
        onWheel={onWheel}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          display: status === 'connected' ? 'block' : 'none',
          ...(fitted
            ? { width: fitted.width, height: fitted.height }
            : { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }),
          cursor: cursorCss,
        }}
      />
    </div>
  )
}
