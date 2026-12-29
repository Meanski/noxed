import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { FramePainter, type RdpFrame } from '../framePainter'

let frames: Array<() => void> = []
const runFrame = () => frames.splice(0).forEach((f) => f())

class FakeImageData {
  constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
}

beforeEach(() => {
  frames = []
  vi.stubGlobal('ImageData', FakeImageData)
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => { frames = [] })
})
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const putImageData = vi.fn()
  const canvas = { width: 0, height: 0, getContext: () => ({ putImageData }) } as unknown as HTMLCanvasElement
  const onPainted = vi.fn()
  return { canvas, putImageData, onPainted, painter: new FramePainter(() => canvas, onPainted) }
}

const frame = (seq: number, size: number, rects: RdpFrame['rects'], pixels?: Uint8Array): RdpFrame => ({
  seq,
  descW: size,
  descH: size,
  rects,
  pixels: pixels ?? new Uint8Array(rects.reduce((n, r) => n + r.w * r.h * 4, 0)),
})

describe('FramePainter', () => {
  it('paints every frame that arrived since the last animation frame, then reports the newest', () => {
    const { painter, putImageData, onPainted } = setup()
    painter.push(frame(1, 8, [{ x: 0, y: 0, w: 8, h: 8 }]))
    painter.push(frame(2, 8, [{ x: 1, y: 2, w: 1, h: 1 }, { x: 5, y: 6, w: 2, h: 1 }]))
    expect(putImageData).not.toHaveBeenCalled()
    expect(frames).toHaveLength(1)
    runFrame()
    expect(putImageData.mock.calls.map(([, x, y]) => [x, y])).toEqual([[0, 0], [1, 2], [5, 6]])
    expect(onPainted.mock.calls).toEqual([[2, { width: 8, height: 8 }]])
  })

  it('gives each rectangle its own pixels, without copying them', () => {
    const { painter, putImageData } = setup()
    // A view into a larger buffer, as IPC may deliver it.
    const pixels = new Uint8Array(new ArrayBuffer(100), 20, 12).map((_, i) => i)
    const view = new Uint8Array(pixels.buffer, pixels.byteOffset, 12)
    painter.push(frame(1, 4, [{ x: 0, y: 0, w: 1, h: 1 }, { x: 2, y: 0, w: 1, h: 2 }], view))
    runFrame()
    const [first, second] = putImageData.mock.calls.map(([img]) => (img as FakeImageData).data)
    expect([...first]).toEqual([0, 1, 2, 3])
    expect([...second]).toEqual([4, 5, 6, 7, 8, 9, 10, 11])
    expect(first.buffer).toBe(view.buffer)
  })

  it('follows a desktop resize between two frames', () => {
    const { painter, canvas, onPainted } = setup()
    painter.push(frame(1, 8, [{ x: 0, y: 0, w: 8, h: 8 }]))
    painter.push(frame(2, 6, [{ x: 0, y: 0, w: 6, h: 6 }]))
    runFrame()
    expect([canvas.width, canvas.height]).toEqual([6, 6])
    expect(onPainted).toHaveBeenCalledWith(2, { width: 6, height: 6 })
  })

  it('neither paints nor reports after being disposed', () => {
    const { painter, putImageData, onPainted } = setup()
    painter.push(frame(1, 1, [{ x: 0, y: 0, w: 1, h: 1 }]))
    painter.dispose()
    runFrame()
    expect(putImageData).not.toHaveBeenCalled()
    expect(onPainted).not.toHaveBeenCalled()
  })
})
