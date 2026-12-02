import { useEffect, useRef, useState } from 'react'
import type { Tab } from '../../store'
import { useAppStore } from '../../store'
import { useElementSize } from '../../lib/useElementSize'
import { keyCommand, PASTE_CHORD, scancodeFor, type Scancode } from './scancodes'
import { desktopSizeFor, FALLBACK_DESKTOP, fitSize, type Size } from './rdpLayout'

// Interactive RDP desktop: the FreeRDP sidecar streams RGBA frames over IPC and
// we blit each one to a canvas; mouse and keyboard events are translated to the
// sidecar's stdin input grammar (see sidecar.c) and sent back. The session
// follows the pane's size (Display Control) and the canvas is scaled to fit
// whenever it doesn't. Clipboard text syncs both ways: main writes what is
// copied in the session to the local clipboard, and we ask main to offer the
// local clipboard to the session on focus and paste.

type Status = 'connecting' | 'connected' | 'error' | 'closed'

// Browser wheel deltas are pixels for most devices; one physical mouse-wheel
// notch is ~100px in Chromium. Trackpads emit many small deltas, so we
// accumulate and only send a 120-unit RDP notch per WHEEL_NOTCH_PX scrolled.
const WHEEL_NOTCH_PX = 100
// WheelEvent.deltaMode → pixels per unit (0=pixel, 1=line, 2=page).
const WHEEL_MODE_PX = [1, 40, 300]
// React button (0=left, 1=middle, 2=right) → sidecar button (0=left, 1=right, 2=middle).
const SIDECAR_BUTTON: Record<number, number> = { 0: 0, 1: 2, 2: 1 }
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
  // rAF-coalesced pointer move: moves fire far faster than we need to send them.
  const moveRaf = useRef(0)
  const pendingMove = useRef<[number, number] | null>(null)
  const wheelAccum = useRef(0)
  // Keys currently held on the remote. Released on blur, otherwise a key held
  // while focus leaves the pane (e.g. Ctrl then Cmd-Tab) stays stuck down.
  const heldKeys = useRef(new Map<string, Scancode>())
  const sessions = useAppStore((s) => s.sessions)
  const [status, setStatus] = useState<Status>('connecting')
  const [message, setMessage] = useState<string>('')
  const [capturing, setCapturing] = useState(false)
  // The remote desktop size, mirrored from the canvas backing store so the
  // fit-to-pane style re-renders when a resize lands.
  const [desktop, setDesktop] = useState<Size | null>(null)
  const pane = useElementSize(containerRef)

  useEffect(() => {
    const session = sessions.find((s) => s.id === tab.sessionId)
    if (!session) {
      setStatus('error')
      setMessage('No connection associated with this tab')
      return
    }

    let rdpId: string | null = null
    let disposed = false
    const offFns: Array<() => void> = []

    // Each frame is one dirty rectangle. Apply it straight away — we must NOT
    // coalesce to "latest wins" like a full-frame stream would, or we'd drop
    // regions and paint a torn desktop. Each putImageData is just the changed
    // sub-rect, so this stays cheap even at full Retina resolution.
    const paint = (
      id: string,
      frame: { descW: number; descH: number; x: number; y: number; w: number; h: number; pixels: Uint8Array },
    ) => {
      if (id !== rdpId || disposed) return
      const canvas = canvasRef.current
      if (!canvas) return
      // Size the canvas once to the desktop. Resizing clears it, but the server
      // sends a full-desktop rect on first paint (and after any resize) anyway.
      if (canvas.width !== frame.descW || canvas.height !== frame.descH) {
        canvas.width = frame.descW
        canvas.height = frame.descH
        setDesktop({ width: frame.descW, height: frame.descH })
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      // pixels is RGBA (sidecar already swizzled + forced alpha). Copy into a
      // fresh clamped array so ImageData gets a plain ArrayBuffer-backed view.
      const img = new ImageData(new Uint8ClampedArray(frame.pixels), frame.w, frame.h)
      ctx.putImageData(img, frame.x, frame.y)
      setStatus((s) => (s === 'connected' ? s : 'connected'))
    }

    offFns.push(
      window.api.rdp.onFrame(paint),
      window.api.rdp.onClose((id, error) => {
        if (id !== rdpId) return
        setStatus(error ? 'error' : 'closed')
        if (error) setMessage(error)
      }),
    )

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
        const id = await window.api.rdp.connect({
          host: session.host,
          // RDP connections store 3389; fall back for non-RDP hosts opened ad hoc.
          port: session.port || 3389,
          username: session.username,
          password,
          width: size.width,
          height: size.height,
        })
        if (disposed) {
          // Component was unmounted while connect was in progress
          window.api.rdp.disconnect(id).catch(() => {})
        } else {
          rdpId = id
          rdpIdRef.current = id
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
      heldKeys.current.clear()
      if (moveRaf.current) cancelAnimationFrame(moveRaf.current)
      moveRaf.current = 0
      offFns.forEach((off) => off())
      if (rdpId) window.api.rdp.disconnect(rdpId).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.sessionId])

  // --- input plumbing (pointer + keyboard → sidecar stdin) -------------------
  const send = (line: string): void => {
    const id = rdpIdRef.current
    if (id) window.api.rdp.sendInput(id, line)
  }

  // Follow the pane: once it has been still for RESIZE_DEBOUNCE_MS, ask the
  // session for a matching desktop. Servers without Display Control ignore
  // this, and the canvas keeps scaling to fit instead.
  useEffect(() => {
    if (status !== 'connected') return
    const target = desktopSizeFor(pane.width, pane.height, window.devicePixelRatio)
    if (!target) return // hidden tab: keep the current desktop
    const timer = setTimeout(() => {
      const canvas = canvasRef.current
      if (canvas && canvas.width === target.width && canvas.height === target.height) return
      send(`rs ${target.width} ${target.height}`)
    }, RESIZE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.width, pane.height, status])

  const syncClipboard = (): void => {
    const id = rdpIdRef.current
    if (id) window.api.rdp.syncClipboard(id)
  }

  // A local paste — Cmd+V (Cmd shortcuts stay local) or the Edit menu. Offer
  // the local text first, then press Ctrl+V in the session so it pastes that
  // text. If V is already held remotely, the user's own Ctrl+V was forwarded
  // as keys and the session pastes on its own; a chord would paste twice.
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    e.preventDefault()
    syncClipboard()
    if (heldKeys.current.has('KeyV')) return
    for (const line of PASTE_CHORD) send(line)
  }

  // Map a mouse event to desktop pixel coordinates. The canvas backing store is
  // the RDP desktop size; its on-screen rect is letterboxed/scaled by CSS, so we
  // rescale by the ratio and clamp into range.
  const toDesktop = (e: React.MouseEvent): [number, number] | null => {
    const canvas = canvasRef.current
    if (!canvas?.width || !canvas.height) return null
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    const x = Math.round(((e.clientX - rect.left) / rect.width) * canvas.width)
    const y = Math.round(((e.clientY - rect.top) / rect.height) * canvas.height)
    return [
      Math.min(canvas.width - 1, Math.max(0, x)),
      Math.min(canvas.height - 1, Math.max(0, y)),
    ]
  }

  const onPointerMove = (e: React.MouseEvent): void => {
    const p = toDesktop(e)
    if (!p) return
    pendingMove.current = p
    if (!moveRaf.current) {
      moveRaf.current = requestAnimationFrame(() => {
        moveRaf.current = 0
        const m = pendingMove.current
        pendingMove.current = null
        if (m) send(`mv ${m[0]} ${m[1]}`)
      })
    }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const button = SIDECAR_BUTTON[e.button]
    if (button === undefined) return
    keyInputRef.current?.focus() // so keyboard events land on this pane
    // Capture so the matching button-up still reaches us when the pointer is
    // released outside the canvas; otherwise the remote button stays held.
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const p = toDesktop(e)
    if (!p) return
    send(`md ${p[0]} ${p[1]} ${button}`)
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const button = SIDECAR_BUTTON[e.button]
    if (button === undefined) return
    const p = toDesktop(e)
    if (!p) return
    send(`mu ${p[0]} ${p[1]} ${button}`)
  }

  const onWheel = (e: React.WheelEvent): void => {
    const p = toDesktop(e)
    if (!p) return
    wheelAccum.current += e.deltaY * (WHEEL_MODE_PX[e.deltaMode] ?? 1)
    // RDP: positive rotation = wheel-up; browser deltaY is positive scrolling down.
    while (Math.abs(wheelAccum.current) >= WHEEL_NOTCH_PX) {
      const down = wheelAccum.current > 0
      wheelAccum.current += down ? -WHEEL_NOTCH_PX : WHEEL_NOTCH_PX
      send(`mw ${p[0]} ${p[1]} ${down ? -120 : 120}`)
    }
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
    if (e.metaKey) return
    const sc = scancodeFor(e.code)
    if (!sc) return
    e.preventDefault()
    heldKeys.current.set(e.code, sc)
    send(keyCommand(true, sc))
  }

  // Release whatever was actually pressed remotely, even if Cmd went down in
  // between — otherwise the key stays held on the remote until blur.
  const onKeyUp = (e: React.KeyboardEvent): void => {
    const sc = heldKeys.current.get(e.code)
    if (!sc) return
    e.preventDefault()
    heldKeys.current.delete(e.code)
    send(keyCommand(false, sc))
  }

  const releaseHeldKeys = (): void => {
    for (const sc of heldKeys.current.values()) send(keyCommand(false, sc))
    heldKeys.current.clear()
    setCapturing(false)
  }

  const fitted = desktop && fitSize(pane, desktop)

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
        onKeyUp={onKeyUp}
        onFocus={() => {
          setCapturing(true)
          syncClipboard()
        }}
        onBlur={releaseHeldKeys}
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
        onWheel={onWheel}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          display: status === 'connected' ? 'block' : 'none',
          ...(fitted
            ? { width: fitted.width, height: fitted.height }
            : { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }),
          cursor: 'default',
        }}
      />
    </div>
  )
}
