// Sizing for the RDP view: which desktop size to ask the session for, and how
// big to draw the canvas when the desktop doesn't match the pane.

export interface Size {
  width: number
  height: number
}

// Mirrors the bounds rdp.ts accepts for connect and the "rs" resize command.
const MIN_DESKTOP = 200
const MAX_DESKTOP = 7680

// Used when the pane has no size yet (not laid out, or a hidden tab); the
// session is resized to the pane once it shows.
export const FALLBACK_DESKTOP: Size = { width: 1280, height: 800 }

// The desktop size matching a pane of cssWidth×cssHeight, at *physical* pixel
// resolution so the image stays crisp on HiDPI displays (requesting CSS pixels
// gives a half-resolution desktop that the canvas then upscales). Even numbers
// keep RDP codecs and Display Control happy. Null when the pane has no size.
export function desktopSizeFor(cssWidth: number, cssHeight: number, dpr: number): Size | null {
  if (!(cssWidth > 0 && cssHeight > 0)) return null
  const scale = dpr > 0 ? dpr : 1
  const toPixels = (css: number) =>
    Math.min(MAX_DESKTOP, Math.max(MIN_DESKTOP, Math.floor((css * scale) / 2) * 2))
  return { width: toPixels(cssWidth), height: toPixels(cssHeight) }
}

// The largest size with the desktop's aspect ratio that fits the box, in the
// box's units. When the session follows the pane this is the pane itself; when
// it can't (no Display Control on the server, or mid-resize) the desktop is
// scaled up or down without distortion.
export function fitSize(box: Size, desktop: Size): Size | null {
  if (box.width <= 0 || box.height <= 0 || desktop.width <= 0 || desktop.height <= 0) return null
  const scale = Math.min(box.width / desktop.width, box.height / desktop.height)
  return { width: desktop.width * scale, height: desktop.height * scale }
}
