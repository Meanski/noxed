import type { Duplex } from 'node:stream'

/** Pipes two streams into each other; either one failing or closing tears both down. */
export function pipeBoth(a: Duplex, b: Duplex): void {
  a.pipe(b)
  b.pipe(a)
  const teardown = () => {
    a.destroy()
    b.destroy()
  }
  a.on('error', teardown)
  b.on('error', teardown)
  a.on('close', teardown)
  b.on('close', teardown)
}
