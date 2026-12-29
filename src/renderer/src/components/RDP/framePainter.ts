// Paints the session's frames onto the canvas, once per animation frame. Every
// frame carries only what changed, so none may be skipped; the sidecar keeps at
// most two unacknowledged, which bounds the queue. A window that isn't being
// drawn gets no animation frames, so it doesn't acknowledge, and the session
// holds its updates back until it is visible again.

export type RdpFrame = Parameters<Parameters<Window['api']['rdp']['onFrame']>[0]>[1]

export class FramePainter {
  private queue: RdpFrame[] = []
  private raf = 0

  constructor(
    private readonly canvas: () => HTMLCanvasElement | null,
    private readonly onPainted: (lastSeq: number, desktop: { width: number; height: number }) => void,
  ) {}

  push(frame: RdpFrame): void {
    this.queue.push(frame)
    if (!this.raf) this.raf = requestAnimationFrame(() => this.paint())
  }

  dispose(): void {
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.queue = []
  }

  private paint(): void {
    this.raf = 0
    const frames = this.queue
    this.queue = []
    const canvas = this.canvas()
    const last = frames.at(-1)
    if (!canvas || !last) return
    for (const frame of frames) paintFrame(canvas, frame)
    this.onPainted(last.seq, { width: last.descW, height: last.descH })
  }
}

function paintFrame(canvas: HTMLCanvasElement, frame: RdpFrame): void {
  // Resizing clears the canvas; the server repaints the whole desktop after it.
  if (canvas.width !== frame.descW || canvas.height !== frame.descH) {
    canvas.width = frame.descW
    canvas.height = frame.descH
  }
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return
  let offset = frame.pixels.byteOffset
  for (const { x, y, w, h } of frame.rects) {
    // A view, not a copy: the pixels are already opaque RGBA.
    const pixels = new Uint8ClampedArray(frame.pixels.buffer as ArrayBuffer, offset, w * h * 4)
    ctx.putImageData(new ImageData(pixels, w, h), x, y)
    offset += w * h * 4
  }
}
