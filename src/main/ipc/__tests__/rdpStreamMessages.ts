// Builders for the sidecar's stdout messages (see native/rdp-spike/sidecar.c).

const u32 = (...values: number[]): Buffer => {
  const out = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => out.writeUInt32LE(v, i * 4))
  return out
}

type Rect = [x: number, y: number, w: number, h: number]

/** An NXF3 frame; one full-desktop rectangle unless `rects` says otherwise. */
export function frameMessage(
  descW: number,
  descH: number,
  opts: { seq?: number; rects?: Rect[]; fill?: number; dataLen?: number } = {},
): Buffer {
  const { seq = 1, rects = [[0, 0, descW, descH]], fill = 0xab } = opts
  const size = rects.reduce((sum, [, , w, h]) => sum + w * h * 4, 0)
  return Buffer.concat([
    Buffer.from('NXF3'),
    u32(seq, descW, descH, rects.length, opts.dataLen ?? size, ...rects.flat()),
    Buffer.alloc(size, fill),
  ])
}

export function cursorMessage(kind: number, id = 0, w = 0, h = 0, hotX = 0, hotY = 0, dataLen = w * h * 4): Buffer {
  return Buffer.concat([Buffer.from('NXP1'), u32(kind, id, w, h, hotX, hotY, dataLen), Buffer.alloc(w * h * 4, 0x11)])
}

/** `declaredLen` overrides the header's length to model a lying sidecar. */
export function clipboardMessage(payload: string | Buffer, declaredLen?: number): Buffer {
  const data = Buffer.from(payload as string)
  return Buffer.concat([Buffer.from('NXC1'), u32(declaredLen ?? data.length), data])
}

export function displayControlMessage(available: number): Buffer {
  return Buffer.concat([Buffer.from('NXD1'), u32(available)])
}

export function certificateMessage(question: number, host: string, port: number, pem: string, pemLen = pem.length): Buffer {
  return Buffer.concat([
    Buffer.from('NXT1'),
    u32(question, port, Buffer.byteLength(host), pemLen),
    Buffer.from(host),
    Buffer.from(pem),
  ])
}
