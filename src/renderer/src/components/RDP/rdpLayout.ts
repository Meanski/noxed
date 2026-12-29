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

// The scale steps Windows offers in its display settings. Apps lay out and
// pick bitmaps for these, so anything between is rounded down to one.
const SCALE_STEPS = [100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500]

// How much Windows should enlarge text and controls, in percent, on a desktop
// drawn at this device pixel ratio.
export function scaleFactorFor(dpr: number): number {
  // A ratio from a zoomed window is often a hair under its step.
  return SCALE_STEPS.findLast((step) => step <= dpr * 100 + 1) ?? SCALE_STEPS[0]
}

// How big to draw the desktop, in CSS pixels. One that was sized for the pane
// (desktopSizeFor) is drawn pixel for pixel: stretching it over the odd pixel
// left out would blur all of it.
export function displaySize(pane: Size, desktop: Size, dpr: number): Size | null {
  const target = desktopSizeFor(pane.width, pane.height, dpr)
  if (dpr > 0 && target?.width === desktop.width && target.height === desktop.height) {
    const exact = { width: desktop.width / dpr, height: desktop.height / dpr }
    if (exact.width <= pane.width && exact.height <= pane.height) return exact
  }
  return fitSize(pane, desktop)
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
