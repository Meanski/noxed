// Turns the pointer shapes of a session into CSS cursors for the canvas.

export type RdpCursor = Parameters<Parameters<Window['api']['rdp']['onCursor']>[0]>[1]

/** A pointer shape ready to use as a CSS image; sizes in desktop pixels. */
interface CursorImage {
  url: string
  w: number
  h: number
  hotX: number
  hotY: number
}

/** What the pointer looks like now. */
export type CursorLook = 'default' | 'none' | CursorImage

// Chromium ignores cursor images larger than this, in CSS pixels.
const MAX_CURSOR_CSS = 128

/** The CSS `cursor` for a look on a canvas with `density` desktop pixels per CSS pixel. */
export function cursorStyle(look: CursorLook, density: number): string {
  if (typeof look === 'string') return look
  // Drawn at the desktop's own density, so the pointer is as sharp and as big
  // as in the session; one that would be too large is shrunk to the limit.
  const resolution = Math.max(density > 0 ? density : 1, look.w / MAX_CURSOR_CSS, look.h / MAX_CURSOR_CSS)
  const hotX = Math.floor(look.hotX / resolution)
  const hotY = Math.floor(look.hotY / resolution)
  return `image-set(url("${look.url}") ${Number(resolution.toFixed(4))}x) ${hotX} ${hotY}, default`
}

function toImage(shape: Extract<RdpCursor, { kind: 'shape' }>): CursorLook {
  const { w, h, hotX, hotY, pixels } = shape
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return 'default'
  const view = new Uint8ClampedArray(pixels.buffer as ArrayBuffer, pixels.byteOffset, w * h * 4)
  ctx.putImageData(new ImageData(view, w, h), 0, 0)
  return { url: canvas.toDataURL('image/png'), w, h, hotX, hotY }
}

/**
 * Remembers the shapes of one session. The sidecar sends each shape once and
 * then refers to it by id; its ids are limited (main checks them) and reused,
 * so this can't grow without bound.
 */
export class CursorCache {
  private readonly images = new Map<number, CursorLook>()

  resolve(cursor: RdpCursor): CursorLook {
    if (cursor.kind === 'default') return 'default'
    if (cursor.kind === 'hidden') return 'none'
    if (cursor.kind === 'cached') return this.images.get(cursor.id) ?? 'default'
    const image = toImage(cursor)
    this.images.set(cursor.id, image)
    return image
  }
}
