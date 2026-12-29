// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CursorCache, cursorStyle } from '../rdpCursor'

const putImageData = vi.fn()

beforeEach(() => {
  putImageData.mockClear()
  vi.stubGlobal('ImageData', class {
    constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
  })
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({ putImageData }) as never
  HTMLCanvasElement.prototype.toDataURL = vi.fn(function (this: HTMLCanvasElement) {
    return `data:image/png;base64,${this.width}x${this.height}`
  })
})
afterEach(() => vi.unstubAllGlobals())

const image = { url: 'data:x', w: 32, h: 32, hotX: 6, hotY: 7 }

describe('cursorStyle', () => {
  it('passes the plain looks through', () => {
    expect(cursorStyle('default', 2)).toBe('default')
    expect(cursorStyle('none', 2)).toBe('none')
  })

  it('draws a pointer at the density of the desktop, with its hotspot in CSS pixels', () => {
    expect(cursorStyle(image, 1)).toBe('image-set(url("data:x") 1x) 6 7, default')
    expect(cursorStyle(image, 2)).toBe('image-set(url("data:x") 2x) 3 3, default')
    expect(cursorStyle(image, 4 / 3)).toBe('image-set(url("data:x") 1.3333x) 4 5, default')
  })

  it('shrinks a pointer Chromium would refuse for its size', () => {
    const large = { url: 'data:x', w: 384, h: 192, hotX: 383, hotY: 0 }
    expect(cursorStyle(large, 1)).toBe('image-set(url("data:x") 3x) 127 0, default')
  })

  it('survives a density that makes no sense', () => {
    expect(cursorStyle(image, 0)).toContain(' 1x)')
    expect(cursorStyle(image, Number.NaN)).toContain(' 1x)')
  })
})

describe('CursorCache', () => {
  const shape = (id: number, w: number, h: number) =>
    ({ kind: 'shape', id, w, h, hotX: 1, hotY: 2, pixels: new Uint8Array(w * h * 4) }) as const

  it('turns a shape into an image and finds it again by id', () => {
    const cache = new CursorCache()
    const look = cache.resolve(shape(3, 4, 5))
    expect(look).toEqual({ url: 'data:image/png;base64,4x5', w: 4, h: 5, hotX: 1, hotY: 2 })
    expect(cache.resolve({ kind: 'cached', id: 3 })).toBe(look)
    expect(putImageData).toHaveBeenCalledTimes(1)
  })

  it('replaces a shape whose id is reused', () => {
    const cache = new CursorCache()
    cache.resolve(shape(3, 4, 5))
    const newer = cache.resolve(shape(3, 8, 8))
    expect(cache.resolve({ kind: 'cached', id: 3 })).toBe(newer)
  })

  it('knows the default and hidden pointers, and falls back for an id it never saw', () => {
    const cache = new CursorCache()
    expect(cache.resolve({ kind: 'default' })).toBe('default')
    expect(cache.resolve({ kind: 'hidden' })).toBe('none')
    expect(cache.resolve({ kind: 'cached', id: 9 })).toBe('default')
  })
})
