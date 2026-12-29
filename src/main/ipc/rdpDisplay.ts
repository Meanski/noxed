import Store from 'electron-store'
import { hostKeyOf } from './rdpCertificates'

// Servers without the Display Control channel (Windows 7 / Server 2008 R2 and
// older) also ignore the scale factor sent at connect, so a desktop at the full
// resolution of a HiDPI screen shows its text at half size or less. That is only
// known once the session is up, so it is remembered for the next connection,
// which then asks for a smaller desktop that the canvas scales up.

export interface RdpGeometry {
  width: number
  height: number
  /** Percent, 100–500. */
  scale: number
}

const store = new Store<{ unscalable: string[] }>({
  name: 'rdp-display',
  defaults: { unscalable: [] },
})

const MAX_REMEMBERED = 200
const MIN_DESKTOP = 200

/** The same pane in unscaled pixels, for a server that can't scale its text. */
export function unscaledGeometry({ width, height, scale }: RdpGeometry): RdpGeometry {
  const toLogical = (pixels: number) => Math.max(MIN_DESKTOP, Math.round((pixels * 100) / scale / 2) * 2)
  return { width: toLogical(width), height: toLogical(height), scale: 100 }
}

export function connectGeometry(host: string, port: number, wanted: RdpGeometry): RdpGeometry {
  return store.get('unscalable').includes(hostKeyOf(host, port)) ? unscaledGeometry(wanted) : wanted
}

export function rememberDisplayControl(host: string, port: number, available: boolean): void {
  const key = hostKeyOf(host, port)
  const known = store.get('unscalable')
  if (known.includes(key) === !available) return
  const others = known.filter((k) => k !== key)
  store.set('unscalable', available ? others : [...others, key].slice(-MAX_REMEMBERED))
}
