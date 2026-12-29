// Parses the RDP sidecar's stdout (the message formats are documented at the
// top of native/rdp-spike/sidecar.c). Every byte is copied once, straight into
// the buffer of the message it belongs to, so the cost stays linear no matter
// how many chunks a frame arrives in. Everything is validated before anything
// is allocated for it: a desync must not make us buffer toward a bogus length.

export interface RdpRect {
  x: number
  y: number
  w: number
  h: number
}

/** Everything that changed on screen since the previous frame. */
export interface RdpFrame {
  seq: number
  descW: number
  descH: number
  rects: RdpRect[]
  /** Each rectangle's RGBA pixels in turn, tightly packed. */
  pixels: Uint8Array
}

export type RdpCursor =
  | { kind: 'default' }
  | { kind: 'hidden' }
  | { kind: 'shape'; id: number; w: number; h: number; hotX: number; hotY: number; pixels: Uint8Array }
  | { kind: 'cached'; id: number }

export interface RdpCertificateQuestion {
  question: number
  host: string
  port: number
  pem: string
}

export interface RdpStreamHandlers {
  onFrame: (frame: RdpFrame) => void
  onCursor: (cursor: RdpCursor) => void
  onClipboard: (utf8: Buffer) => void
  onDisplayControl: (available: boolean) => void
  onCertificate: (question: RdpCertificateQuestion) => void
  /** Bytes that belong to no message, e.g. a library logging to stdout. */
  onStray: (sample: Buffer, count: number) => void
}

/** Clipboard text crossing the boundary either way, in UTF-8 bytes. */
export const MAX_CLIPBOARD_BYTES = 1024 * 1024
export const MAX_DESKTOP = 7680
const MAX_FRAME_BYTES = 64 * 1024 * 1024
const MAX_RECTS = 64
const MAX_CURSOR = 384
const MAX_CURSOR_ID = 512
const MAX_HOST_BYTES = 255
const MAX_PEM_BYTES = 256 * 1024
const MAX_STRAY_SAMPLE = 96

const MAGIC_BYTES = 4
const FRAME_HEADER_BYTES = 24
const RECT_BYTES = 16
const CURSOR_HEADER_BYTES = 32
const CERT_HEADER_BYTES = 20
/** Clipboard and display control: the magic and one number. */
const SHORT_HEADER_BYTES = 8
const MAX_HEADER_BYTES = FRAME_HEADER_BYTES + MAX_RECTS * RECT_BYTES
const FIRST_MAGIC_BYTE = 'N'.charCodeAt(0)

/** The rest of a message once its header checked out. */
interface Body {
  headerBytes: number
  length: number
  done: (bytes: Buffer) => void
}

/** What a header prefix amounts to: more bytes needed, a full header, or not a message. */
type HeaderResult = { need: number } | Body | null

export class RdpStreamParser {
  private readonly head = Buffer.alloc(MAX_HEADER_BYTES)
  private headLen = 0
  private need = MAGIC_BYTES
  private body: { bytes: Buffer; filled: number; done: (bytes: Buffer) => void } | null = null
  private strayCount = 0
  private readonly straySample = Buffer.alloc(MAX_STRAY_SAMPLE)

  constructor(private readonly handlers: RdpStreamHandlers) {}

  push(chunk: Buffer): void {
    let offset = 0
    while (offset < chunk.length) {
      offset += this.body ? this.fillBody(chunk, offset) : this.fillHead(chunk, offset)
    }
    this.reportStray()
  }

  private fillBody(chunk: Buffer, offset: number): number {
    const body = this.body!
    const copied = chunk.copy(body.bytes, body.filled, offset)
    body.filled += copied
    if (body.filled === body.bytes.length) {
      this.body = null
      body.done(body.bytes)
    }
    return copied
  }

  private fillHead(chunk: Buffer, offset: number): number {
    const copied = chunk.copy(this.head, this.headLen, offset, offset + this.need - this.headLen)
    this.headLen += copied
    while (this.headLen >= this.need) {
      const result = this.readHeader()
      if (result === null) {
        this.resync()
      } else if ('need' in result) {
        this.need = result.need
      } else {
        this.startBody(result)
        break
      }
    }
    return copied
  }

  private startBody({ headerBytes, length, done }: Body): void {
    this.reportStray()
    // The header is read in exact steps, so nothing of the body is in `head`
    // unless a resync left some there.
    const spare = this.head.subarray(headerBytes, this.headLen)
    // Its own allocation, not a slice of Node's shared pool: IPC serializes a
    // view's whole underlying buffer.
    const bytes = Buffer.allocUnsafeSlow(length)
    const filled = spare.copy(bytes)
    const leftover = Buffer.from(spare.subarray(filled))
    this.headLen = 0
    this.need = MAGIC_BYTES
    if (filled === length) done(bytes)
    else this.body = { bytes, filled, done }
    if (leftover.length > 0) this.push(leftover)
  }

  // Drops bytes up to the next one that could start a magic.
  private resync(): void {
    const next = this.head.subarray(0, this.headLen).indexOf(FIRST_MAGIC_BYTE, 1)
    const dropped = next === -1 ? this.headLen : next
    if (this.strayCount < MAX_STRAY_SAMPLE) this.head.copy(this.straySample, this.strayCount, 0, dropped)
    this.strayCount += dropped
    this.head.copyWithin(0, dropped, this.headLen)
    this.headLen -= dropped
    this.need = MAGIC_BYTES
  }

  private reportStray(): void {
    if (this.strayCount === 0) return
    const count = this.strayCount
    this.strayCount = 0
    this.handlers.onStray(Buffer.from(this.straySample.subarray(0, Math.min(count, MAX_STRAY_SAMPLE))), count)
  }

  private readHeader(): HeaderResult {
    switch (this.head.toString('latin1', 0, MAGIC_BYTES)) {
      case 'NXF3': return this.readFrameHeader()
      case 'NXP1': return this.readCursorHeader()
      case 'NXC1': return this.readClipboardHeader()
      case 'NXD1': return this.readDisplayControl()
      case 'NXT1': return this.readCertificateHeader()
      default: return null
    }
  }

  /** The header's `index`-th u32 after the magic. */
  private field(index: number): number {
    return this.head.readUInt32LE(MAGIC_BYTES + index * 4)
  }

  private readFrameHeader(): HeaderResult {
    if (this.headLen < FRAME_HEADER_BYTES) return { need: FRAME_HEADER_BYTES }
    const [seq, descW, descH, count, dataLen] = [0, 1, 2, 3, 4].map((i) => this.field(i))
    if (descW === 0 || descH === 0 || descW > MAX_DESKTOP || descH > MAX_DESKTOP) return null
    if (count === 0 || count > MAX_RECTS || dataLen > MAX_FRAME_BYTES) return null
    const headerBytes = FRAME_HEADER_BYTES + count * RECT_BYTES
    if (this.headLen < headerBytes) return { need: headerBytes }

    const rects: RdpRect[] = []
    let expected = 0
    for (let i = 0; i < count; i++) {
      const [x, y, w, h] = [5, 6, 7, 8].map((f) => this.field(f + i * 4))
      if (w === 0 || h === 0 || w > descW || h > descH || x > descW - w || y > descH - h) return null
      expected += w * h * 4
      rects.push({ x, y, w, h })
    }
    if (dataLen !== expected) return null
    return {
      headerBytes,
      length: dataLen,
      done: (pixels) => this.handlers.onFrame({ seq, descW, descH, rects, pixels }),
    }
  }

  private readCursorHeader(): HeaderResult {
    if (this.headLen < CURSOR_HEADER_BYTES) return { need: CURSOR_HEADER_BYTES }
    const headerBytes = CURSOR_HEADER_BYTES
    const [kind, id, w, h, hotX, hotY, dataLen] = [0, 1, 2, 3, 4, 5, 6].map((i) => this.field(i))
    if (id > MAX_CURSOR_ID) return null
    if (kind === 2) {
      if (w === 0 || h === 0 || w > MAX_CURSOR || h > MAX_CURSOR || hotX >= w || hotY >= h) return null
      if (dataLen !== w * h * 4) return null
      return {
        headerBytes,
        length: dataLen,
        done: (pixels) => this.handlers.onCursor({ kind: 'shape', id, w, h, hotX, hotY, pixels }),
      }
    }
    if (dataLen !== 0) return null
    if (kind === 0) return { headerBytes, length: 0, done: () => this.handlers.onCursor({ kind: 'default' }) }
    if (kind === 1) return { headerBytes, length: 0, done: () => this.handlers.onCursor({ kind: 'hidden' }) }
    if (kind === 3 && id > 0) return { headerBytes, length: 0, done: () => this.handlers.onCursor({ kind: 'cached', id }) }
    return null
  }

  private readClipboardHeader(): HeaderResult {
    if (this.headLen < SHORT_HEADER_BYTES) return { need: SHORT_HEADER_BYTES }
    const length = this.field(0)
    if (length === 0 || length > MAX_CLIPBOARD_BYTES) return null
    return { headerBytes: SHORT_HEADER_BYTES, length, done: (utf8) => this.handlers.onClipboard(utf8) }
  }

  private readDisplayControl(): HeaderResult {
    if (this.headLen < SHORT_HEADER_BYTES) return { need: SHORT_HEADER_BYTES }
    const available = this.field(0)
    if (available > 1) return null
    return { headerBytes: SHORT_HEADER_BYTES, length: 0, done: () => this.handlers.onDisplayControl(available === 1) }
  }

  private readCertificateHeader(): HeaderResult {
    if (this.headLen < CERT_HEADER_BYTES) return { need: CERT_HEADER_BYTES }
    const [question, port, hostLen, pemLen] = [0, 1, 2, 3].map((i) => this.field(i))
    if (question === 0 || port === 0 || port > 65535) return null
    if (hostLen === 0 || hostLen > MAX_HOST_BYTES || pemLen === 0 || pemLen > MAX_PEM_BYTES) return null
    return {
      headerBytes: CERT_HEADER_BYTES,
      length: hostLen + pemLen,
      done: (bytes) =>
        this.handlers.onCertificate({
          question,
          port,
          host: bytes.toString('utf8', 0, hostLen),
          pem: bytes.toString('latin1', hostLen),
        }),
    }
  }
}
