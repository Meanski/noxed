// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act, cleanup, fireEvent } from '@testing-library/react'
import RdpView from '../RdpView'
import { useAppStore } from '../../../store'
import { installWindowApi, seedStore, makeSession, makeTab, WindowApiMock } from '../../../__tests__/harness'

// jsdom has no canvas: return a stub 2d context so blit() can run.
const putImageData = vi.fn()
const ctxStub = { putImageData } as unknown as CanvasRenderingContext2D

// Minimal ImageData for environments where jsdom does not provide one.
class FakeImageData {
  data: Uint8ClampedArray
  width: number
  height: number
  constructor(data: Uint8ClampedArray, width: number, height: number) {
    this.data = data
    this.width = width
    this.height = height
  }
}

// jsdom has no ResizeObserver: capture the callback so tests can resize the pane.
let resizeCb: ResizeObserverCallback | null = null
class FakeResizeObserver {
  constructor(cb: ResizeObserverCallback) {
    resizeCb = cb
  }
  observe() {}
  disconnect() {}
}
function resizePane(width: number, height: number) {
  act(() => {
    resizeCb?.([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver)
  })
}

type FrameCb = Parameters<Window['api']['rdp']['onFrame']>[0]
type CursorCb = Parameters<Window['api']['rdp']['onCursor']>[0]
type CloseCb = (id: string, error?: string) => void

// Full-desktop rect at the origin — the common shape in these tests.
const fullFrame = (w: number, h: number, seq = 1): Parameters<FrameCb>[1] => ({
  seq,
  descW: w,
  descH: h,
  rects: [{ x: 0, y: 0, w, h }],
  pixels: new Uint8Array(w * h * 4),
})

function setup(opts: {
  session?: ReturnType<typeof makeSession> | null
  password?: string
  connectImpl?: (...args: unknown[]) => Promise<string>
} = {}) {
  const session = opts.session === undefined ? makeSession({ type: 'rdp', port: 3389 }) : opts.session
  let frameCb: FrameCb = () => {}
  let closeCb: CloseCb = () => {}
  let cursorCb: CursorCb = () => {}
  let scaleUnsupportedCb: (id: string) => void = () => {}
  const api = installWindowApi({
    sessions: { getCredentials: vi.fn().mockResolvedValue({ password: opts.password ?? 'secret' }) },
    rdp: {
      connect: vi.fn(opts.connectImpl ?? (() => Promise.resolve('rdp-1'))),
      onFrame: vi.fn((cb: FrameCb) => { frameCb = cb; return () => {} }),
      onCursor: vi.fn((cb: CursorCb) => { cursorCb = cb; return () => {} }),
      onScaleUnsupported: vi.fn((cb: (id: string) => void) => { scaleUnsupportedCb = cb; return () => {} }),
      onClose: vi.fn((cb: CloseCb) => { closeCb = cb; return () => {} }),
    },
  })
  seedStore({ sessions: session ? [session] : [] })
  useAppStore.setState({ notifications: [] })
  const tab = makeTab({ view: 'rdp', sessionId: session?.id ?? 'missing' })
  const utils = render(<RdpView tab={tab} />)
  return { api, tab, session, getFrameCb: () => frameCb, getCloseCb: () => closeCb, getCursorCb: () => cursorCb, getScaleUnsupportedCb: () => scaleUnsupportedCb, ...utils }
}

async function flushConnect(api: WindowApiMock) {
  await waitFor(() => expect(api.rdp.connect).toHaveBeenCalled())
  await act(async () => {}) // let rdpId assignment settle
}

beforeEach(() => {
  cleanup()
  putImageData.mockClear()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  if (!(globalThis as any).ImageData) vi.stubGlobal('ImageData', FakeImageData)
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(ctxStub) as any
  resizeCb = null
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('RdpView', () => {
  it('errors when the tab has no associated session', () => {
    setup({ session: null })
    expect(screen.getByText('RDP connection failed')).toBeTruthy()
    expect(screen.getByText('No connection associated with this tab')).toBeTruthy()
  })

  it('errors when no password is saved (no connect attempt)', async () => {
    const { api } = setup({ password: '' })
    await waitFor(() =>
      expect(screen.getByText('No password saved for this connection. Edit it and add one.')).toBeTruthy(),
    )
    expect(api.rdp.connect).not.toHaveBeenCalled()
  })

  it('connects with session credentials and fallback geometry', async () => {
    const { api, session } = setup()
    await flushConnect(api)
    expect(api.rdp.connect).toHaveBeenCalledWith({
      host: session!.host,
      port: 3389,
      username: session!.username,
      password: 'secret',
      width: 1280, // pane not laid out in jsdom → fallback
      height: 800,
      scale: 100,
    })
    expect(screen.getByText('Connecting to RDP host…')).toBeTruthy()
  })

  it('connects at the pane size in physical pixels', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 901, height: 500 } as DOMRect)
    vi.stubGlobal('devicePixelRatio', 2)
    const { api } = setup()
    await flushConnect(api)
    expect(api.rdp.connect.mock.calls[0][0]).toMatchObject({ width: 1802, height: 1000, scale: 200 })
  })

  it('falls back to port 3389 when the session has no port', async () => {
    const { api } = setup({ session: makeSession({ type: 'rdp', port: 0 }) })
    await flushConnect(api)
    expect(api.rdp.connect.mock.calls[0][0].port).toBe(3389)
  })

  it('paints incoming frames to the canvas and flips to connected', async () => {
    const { api, getFrameCb, container } = setup()
    await flushConnect(api)
    act(() => { getFrameCb()('rdp-1', fullFrame(2, 2, 5)) })
    expect(putImageData).toHaveBeenCalledTimes(1)
    expect(api.rdp.ackFrame).toHaveBeenCalledWith('rdp-1', 5)
    const canvas = container.querySelector('canvas')!
    expect(canvas.width).toBe(2)
    expect(canvas.height).toBe(2)
    expect(canvas.style.display).toBe('block')
    expect(screen.queryByText('Connecting to RDP host…')).toBeNull()
  })

  it('ignores frames for other rdp session ids', async () => {
    const { api, getFrameCb } = setup()
    await flushConnect(api)
    act(() => { getFrameCb()('other-id', fullFrame(2, 2)) })
    expect(putImageData).not.toHaveBeenCalled()
    expect(screen.getByText('Connecting to RDP host…')).toBeTruthy()
  })

  it('shows the session\'s pointer on the canvas', async () => {
    const { api, getFrameCb, getCursorCb, container } = setup()
    await flushConnect(api)
    act(() => { getFrameCb()('rdp-1', fullFrame(2, 2)) })
    const canvas = container.querySelector('canvas')!
    expect(canvas.style.cursor).toBe('default')
    act(() => { getCursorCb()('other-id', { kind: 'hidden' }) })
    expect(canvas.style.cursor).toBe('default')
    act(() => { getCursorCb()('rdp-1', { kind: 'hidden' }) })
    expect(canvas.style.cursor).toBe('none')
  })

  it('says when the server cannot scale its text', async () => {
    const { api, session, getScaleUnsupportedCb } = setup()
    await flushConnect(api)
    act(() => { getScaleUnsupportedCb()('rdp-1') })
    const notes = useAppStore.getState().notifications.map((n) => n.message)
    expect(notes).toEqual([expect.stringContaining(`${session!.host} can't enlarge its text`)])
  })

  it('shows an error when the sidecar closes with an error', async () => {
    const { api, getCloseCb } = setup()
    await flushConnect(api)
    act(() => { getCloseCb()('rdp-1', 'NLA sign-in failed') })
    expect(screen.getByText('RDP connection failed')).toBeTruthy()
    expect(screen.getByText('NLA sign-in failed')).toBeTruthy()
  })

  it('shows session ended on a clean close', async () => {
    const { api, getCloseCb } = setup()
    await flushConnect(api)
    act(() => { getCloseCb()('rdp-1') })
    expect(screen.getByText('RDP session ended')).toBeTruthy()
  })

  it('ignores close events for other ids', async () => {
    const { api, getCloseCb } = setup()
    await flushConnect(api)
    act(() => { getCloseCb()('someone-else', 'boom') })
    expect(screen.getByText('Connecting to RDP host…')).toBeTruthy()
  })

  it('surfaces connect failures', async () => {
    setup({ connectImpl: () => Promise.reject(new Error('sidecar missing')) })
    await waitFor(() => expect(screen.getByText('RDP connection failed')).toBeTruthy())
    expect(screen.getByText('sidecar missing')).toBeTruthy()
  })

  it('disconnects the session on unmount', async () => {
    const { api, unmount } = setup()
    await flushConnect(api)
    unmount()
    expect(api.rdp.disconnect).toHaveBeenCalledWith('rdp-1')
  })

  it('disconnects immediately when unmounted while connect is in flight', async () => {
    let resolveConnect: (id: string) => void = () => {}
    const { api, unmount } = setup({
      connectImpl: () => new Promise<string>(res => { resolveConnect = res }),
    })
    await waitFor(() => expect(api.rdp.connect).toHaveBeenCalled())
    unmount()
    await act(async () => { resolveConnect('late-id') })
    await waitFor(() => expect(api.rdp.disconnect).toHaveBeenCalledWith('late-id'))
  })

  describe('input', () => {
    // Paint a 100×100 desktop and lay the canvas out 1:1 at the origin so
    // client coordinates map straight to desktop pixels.
    async function connected() {
      const ctx = setup()
      await flushConnect(ctx.api)
      act(() => { ctx.getFrameCb()('rdp-1', fullFrame(100, 100)) })
      const canvas = ctx.container.querySelector('canvas')!
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect
      const pane = screen.getByLabelText('Remote desktop keyboard input')
      // The lock state goes out before the first key; get it out of the way.
      fireEvent.keyDown(pane, { code: 'NumLock' })
      ctx.api.rdp.sendInput.mockClear()
      return { ...ctx, canvas, pane }
    }

    it('sends key down/up as scancodes, including the extended flag', async () => {
      const { api, pane } = await connected()
      fireEvent.keyDown(pane, { code: 'KeyA' })
      fireEvent.keyUp(pane, { code: 'KeyA' })
      fireEvent.keyDown(pane, { code: 'ArrowUp' })
      expect(api.rdp.sendInput.mock.calls.map((c: unknown[]) => c[1])).toEqual(['kd 30 0', 'ku 30 0', 'kd 72 1'])
    })

    it('keeps Cmd shortcuts local', async () => {
      const { api, pane } = await connected()
      fireEvent.keyDown(pane, { code: 'KeyW', metaKey: true })
      expect(api.rdp.sendInput).not.toHaveBeenCalled()
    })

    it('still releases a forwarded key when Cmd is held at keyup', async () => {
      const { api, pane } = await connected()
      fireEvent.keyDown(pane, { code: 'KeyA' })
      fireEvent.keyUp(pane, { code: 'KeyA', metaKey: true })
      fireEvent.keyUp(pane, { code: 'KeyZ' }) // never pressed remotely → ignored
      expect(api.rdp.sendInput.mock.calls.map((c: unknown[]) => c[1])).toEqual(['kd 30 0', 'ku 30 0'])
    })

    it('releases held keys when the pane loses focus', async () => {
      const { api, pane } = await connected()
      fireEvent.keyDown(pane, { code: 'ControlLeft', ctrlKey: true })
      fireEvent.keyDown(pane, { code: 'KeyB', ctrlKey: true })
      fireEvent.keyUp(pane, { code: 'KeyB' })
      api.rdp.sendInput.mockClear()
      fireEvent.blur(pane)
      expect(api.rdp.sendInput.mock.calls.map((c: unknown[]) => c[1])).toEqual(['ku 29 0'])
    })

    it('keeps capture out of the tab order and offers a keyboard entry point', async () => {
      const { api, pane } = await connected()
      expect(pane.tabIndex).toBe(-1)
      const control = screen.getByRole('button', { name: /Control remote desktop/ })
      fireEvent.click(control)
      expect(document.activeElement).toBe(pane)
      // Ctrl+Alt+Home hands focus back without sending anything to the remote.
      fireEvent.keyDown(pane, { code: 'Home', ctrlKey: true, altKey: true })
      expect(document.activeElement).toBe(control)
      expect(api.rdp.sendInput).not.toHaveBeenCalled()
    })

    it('focuses keyboard capture and sends button down/up on click', async () => {
      const { api, canvas, pane } = await connected()
      fireEvent.pointerDown(canvas, { button: 0, buttons: 1, clientX: 5, clientY: 6 })
      expect(document.activeElement).toBe(pane)
      fireEvent.pointerUp(canvas, { button: 0, buttons: 0, clientX: 5, clientY: 6 })
      const sent = api.rdp.sendInput.mock.calls.map((c: unknown[]) => c[1])
      expect(sent.filter((line) => !String(line).startsWith('ks'))).toEqual(['mv 5 6', 'md 5 6 0', 'mu 5 6 0'])
    })

    it('keeps focus on keyboard capture through the click', async () => {
      const { canvas } = await connected()
      // The browser's default for mousedown would move focus to the page.
      expect(fireEvent.mouseDown(canvas)).toBe(false)
    })

    it('releases held buttons when the pointer is taken away', async () => {
      const { api, canvas } = await connected()
      fireEvent.pointerDown(canvas, { button: 0, buttons: 1, clientX: 5, clientY: 6 })
      fireEvent.pointerCancel(canvas)
      expect(api.rdp.sendInput).toHaveBeenLastCalledWith('rdp-1', 'mu 5 6 0')
    })

    it('releases everything and lets go of the keyboard when its tab is hidden', async () => {
      const { api, pane } = await connected()
      resizePane(100, 100)
      pane.focus()
      fireEvent.keyDown(pane, { code: 'KeyA' })
      resizePane(0, 0)
      expect(api.rdp.sendInput).toHaveBeenLastCalledWith('rdp-1', 'ku 30 0')
      expect(document.activeElement).not.toBe(pane)
    })

    it('accumulates small wheel deltas into whole notches', async () => {
      const { api, canvas } = await connected()
      fireEvent.wheel(canvas, { deltaY: 30, clientX: 10, clientY: 20 })
      fireEvent.wheel(canvas, { deltaY: 30, clientX: 10, clientY: 20 })
      expect(api.rdp.sendInput).not.toHaveBeenCalled()
      fireEvent.wheel(canvas, { deltaY: 50, clientX: 10, clientY: 20 })
      expect(api.rdp.sendInput.mock.calls.map((c: unknown[]) => c[1])).toEqual(['mv 10 20', 'mw 10 20 -120'])
    })
  })

  describe('resize', () => {
    async function connectedAt(w: number, h: number) {
      const ctx = setup()
      await flushConnect(ctx.api)
      act(() => { ctx.getFrameCb()('rdp-1', fullFrame(w, h)) })
      vi.useFakeTimers()
      return { ...ctx, canvas: ctx.container.querySelector('canvas')! }
    }
    const sent = (api: WindowApiMock) => api.rdp.sendInput.mock.calls.map((c: unknown[]) => c[1])

    it('asks the session to match the pane once it settles', async () => {
      const { api } = await connectedAt(1280, 800)
      resizePane(640, 480)
      act(() => { vi.advanceTimersByTime(299) })
      expect(sent(api)).toEqual([])
      act(() => { vi.advanceTimersByTime(1) })
      expect(sent(api)).toEqual(['rs 640 480 100'])
    })

    it('sends only the last size of a burst', async () => {
      const { api } = await connectedAt(1280, 800)
      resizePane(500, 400)
      act(() => { vi.advanceTimersByTime(100) })
      resizePane(700, 500)
      act(() => { vi.advanceTimersByTime(300) })
      expect(sent(api)).toEqual(['rs 700 500 100'])
    })

    it('does nothing when the desktop already matches or the pane is hidden', async () => {
      const { api } = await connectedAt(640, 480)
      resizePane(640, 480)
      resizePane(0, 0)
      act(() => { vi.advanceTimersByTime(1000) })
      expect(sent(api)).toEqual([])
    })

    it('follows the window to a display with another scale', async () => {
      let changed = () => {}
      vi.stubGlobal('devicePixelRatio', 1)
      vi.stubGlobal('matchMedia', () => ({
        addEventListener: (_type: string, cb: () => void) => { changed = cb },
        removeEventListener: () => {},
      }))
      const { api } = await connectedAt(640, 480)
      resizePane(640, 480)
      act(() => { vi.advanceTimersByTime(300) })
      expect(sent(api)).toEqual([])
      vi.stubGlobal('devicePixelRatio', 2)
      act(() => changed())
      act(() => { vi.advanceTimersByTime(300) })
      expect(sent(api)).toEqual(['rs 1280 960 200'])
    })

    it('scales the canvas to fit the pane, keeping the aspect ratio', async () => {
      const { canvas } = await connectedAt(100, 50)
      resizePane(400, 400)
      expect(canvas.style.width).toBe('400px')
      expect(canvas.style.height).toBe('200px')
    })
  })

  describe('clipboard', () => {
    async function connected() {
      const ctx = setup()
      await flushConnect(ctx.api)
      act(() => { ctx.getFrameCb()('rdp-1', fullFrame(100, 100)) })
      return { ...ctx, pane: screen.getByLabelText('Remote desktop keyboard input') }
    }

    it('offers the local clipboard to the session when the pane takes focus', async () => {
      const { api, pane } = await connected()
      fireEvent.focus(pane)
      expect(api.rdp.syncClipboard).toHaveBeenCalledWith('rdp-1')
    })

    it('turns a local paste into a sync followed by Ctrl+V in the session', async () => {
      const { api, pane } = await connected()
      fireEvent.paste(pane)
      expect(api.rdp.syncClipboard).toHaveBeenCalledWith('rdp-1')
      expect(api.rdp.sendInput.mock.calls.map((c: unknown[]) => c[1])).toEqual([
        'kd 29 0', 'kd 47 0', 'ku 47 0', 'ku 29 0',
      ])
      expect(api.rdp.syncClipboard.mock.invocationCallOrder[0]).toBeLessThan(
        api.rdp.sendInput.mock.invocationCallOrder[0],
      )
    })

    it('does not add a chord when Ctrl+V was already forwarded as keys', async () => {
      const { api, pane } = await connected()
      fireEvent.keyDown(pane, { code: 'ControlLeft', ctrlKey: true })
      fireEvent.keyDown(pane, { code: 'KeyV', ctrlKey: true })
      api.rdp.sendInput.mockClear()
      fireEvent.paste(pane)
      expect(api.rdp.syncClipboard).toHaveBeenCalled()
      expect(api.rdp.sendInput).not.toHaveBeenCalled()
    })
  })
})
