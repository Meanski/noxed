import { describe, it, expect } from 'vitest'
import {
  MAX_CLIPBOARD_BYTES,
  RdpStreamParser,
  type RdpCertificateQuestion,
  type RdpCursor,
  type RdpFrame,
} from '../rdpStream'
import {
  certificateMessage,
  clipboardMessage,
  cursorMessage,
  displayControlMessage,
  frameMessage,
} from './rdpStreamMessages'

function collect() {
  const got = {
    order: [] as string[],
    frames: [] as RdpFrame[],
    cursors: [] as RdpCursor[],
    clipboard: [] as string[],
    display: [] as boolean[],
    certificates: [] as RdpCertificateQuestion[],
    strayBytes: 0,
    straySample: '',
  }
  const parser = new RdpStreamParser({
    onFrame: (f) => { got.order.push('frame'); got.frames.push(f) },
    onCursor: (c) => { got.order.push('cursor'); got.cursors.push(c) },
    onClipboard: (b) => { got.order.push('clipboard'); got.clipboard.push(b.toString('utf8')) },
    onDisplayControl: (a) => { got.order.push('display'); got.display.push(a) },
    onCertificate: (c) => { got.order.push('certificate'); got.certificates.push(c) },
    onStray: (sample, count) => { got.strayBytes += count; got.straySample = sample.toString('latin1') },
  })
  return { parser, got }
}

const everyMessage = () => [
  certificateMessage(1, 'pc.example.com', 3389, 'PEM'),
  displayControlMessage(1),
  frameMessage(8, 8, { seq: 3, rects: [[0, 0, 2, 2], [4, 6, 3, 1]] }),
  cursorMessage(2, 5, 4, 4, 1, 2),
  clipboardMessage('héllo'),
  cursorMessage(3, 5),
  frameMessage(2, 2, { seq: 4 }),
]

describe('RdpStreamParser', () => {
  it('reads a frame with several rectangles', () => {
    const { parser, got } = collect()
    parser.push(frameMessage(8, 8, { seq: 9, rects: [[0, 0, 2, 2], [4, 6, 3, 1]] }))
    expect(got.frames).toHaveLength(1)
    const [frame] = got.frames
    expect(frame).toMatchObject({ seq: 9, descW: 8, descH: 8 })
    expect(frame.rects).toEqual([{ x: 0, y: 0, w: 2, h: 2 }, { x: 4, y: 6, w: 3, h: 1 }])
    expect(frame.pixels).toHaveLength(2 * 2 * 4 + 3 * 4)
  })

  it('hands out pixels in a buffer of exactly their size, so IPC copies nothing else', () => {
    const { parser, got } = collect()
    parser.push(Buffer.concat([frameMessage(2, 2), frameMessage(2, 2, { seq: 2 })]))
    for (const frame of got.frames) expect(frame.pixels.buffer.byteLength).toBe(16)
  })

  it.each([1, 3, 7, 31, 64])('reads every kind of message from chunks of %i bytes', (size) => {
    const { parser, got } = collect()
    const stream = Buffer.concat(everyMessage())
    for (let i = 0; i < stream.length; i += size) parser.push(stream.subarray(i, i + size))
    expect(got.order).toEqual(['certificate', 'display', 'frame', 'cursor', 'clipboard', 'cursor', 'frame'])
    expect(got.strayBytes).toBe(0)
    expect(got.certificates).toEqual([{ question: 1, host: 'pc.example.com', port: 3389, pem: 'PEM' }])
    expect(got.display).toEqual([true])
    expect(got.clipboard).toEqual(['héllo'])
    expect(got.cursors[0]).toMatchObject({ kind: 'shape', id: 5, w: 4, h: 4, hotX: 1, hotY: 2 })
    expect(got.cursors[1]).toEqual({ kind: 'cached', id: 5 })
  })

  it.each([1, 5, 4096])('skips junk between messages, in chunks of %i bytes', (size) => {
    const { parser, got } = collect()
    const junk = Buffer.from('[INFO] No NXF, NNXF3 or NXQ1 here\n')
    const stream = Buffer.concat(everyMessage().flatMap((m) => [junk, m]))
    for (let i = 0; i < stream.length; i += size) parser.push(stream.subarray(i, i + size))
    expect(got.order).toHaveLength(everyMessage().length)
    expect(got.frames.every((f) => f.pixels.every((b) => b === 0xab))).toBe(true)
    expect(got.strayBytes).toBeGreaterThanOrEqual(junk.length)
  })

  it('finds a short message in the bytes of a refused longer header', () => {
    const { parser, got } = collect()
    // Claims 64 rectangles, so the parser collects a long header before refusing it.
    const bogus = frameMessage(8, 8, { rects: Array.from({ length: 64 }, () => [0, 0, 1, 1]), dataLen: 1 })
    bogus.fill(0xff, 24 + 100)
    const hidden = Buffer.concat([displayControlMessage(0), clipboardMessage('found')])
    hidden.copy(bogus, 24 + 200)
    parser.push(Buffer.concat([bogus, frameMessage(1, 1)]))
    expect(got.order).toEqual(['display', 'clipboard', 'frame'])
  })

  it('reports what stray bytes looked like', () => {
    const { parser, got } = collect()
    parser.push(Buffer.from('library log line'))
    expect(got).toMatchObject({ strayBytes: 16, straySample: 'library log line' })
  })

  it.each([
    ['no desktop', frameMessage(0, 0, { rects: [[0, 0, 1, 1]] })],
    ['a desktop over the limit', frameMessage(7681, 1, { rects: [[0, 0, 1, 1]] })],
    ['no rectangles', frameMessage(4, 4, { rects: [] })],
    ['too many rectangles', frameMessage(4, 4, { rects: Array.from({ length: 65 }, () => [0, 0, 1, 1]) })],
    ['an empty rectangle', frameMessage(4, 4, { rects: [[0, 0, 0, 1]] })],
    ['a rectangle past the right edge', frameMessage(4, 4, { rects: [[3, 0, 2, 1]] })],
    ['a rectangle past the bottom', frameMessage(4, 4, { rects: [[0, 4, 1, 1]] })],
    ['an offset that overflows', frameMessage(4, 4, { rects: [[0xffffffff, 0, 2, 1]] })],
    ['a length that does not match its rectangles', frameMessage(2, 2, { dataLen: 15 })],
    ['more pixels than a frame may hold', frameMessage(4, 4, { dataLen: 64 * 1024 * 1024 + 4 })],
    ['a pointer over the size limit', cursorMessage(2, 1, 385, 1)],
    ['a hotspot outside its pointer', cursorMessage(2, 1, 4, 4, 4, 0)],
    ['a pointer id out of range', cursorMessage(3, 513)],
    ['a cached pointer without an id', cursorMessage(3, 0)],
    ['an unknown pointer kind', cursorMessage(4)],
    ['a pointer length that does not match', cursorMessage(2, 1, 2, 2, 0, 0, 12)],
    ['empty clipboard text', clipboardMessage('', 0)],
    ['clipboard text over the cap', clipboardMessage('', MAX_CLIPBOARD_BYTES + 1)],
    ['an unknown display control answer', displayControlMessage(2)],
    ['a certificate without a question number', certificateMessage(0, 'pc', 3389, 'PEM')],
    ['a certificate for an impossible port', certificateMessage(1, 'pc', 65536, 'PEM')],
    ['a certificate without a host', certificateMessage(1, '', 3389, 'PEM')],
    ['a certificate over the limit', certificateMessage(1, 'pc', 3389, 'PEM', 256 * 1024 + 1)],
  ])('refuses %s and carries on with the next message', (_label, message) => {
    const { parser, got } = collect()
    parser.push(message)
    parser.push(clipboardMessage('next'))
    expect(got.order).toEqual(['clipboard'])
    expect(got.clipboard).toEqual(['next'])
  })
})
