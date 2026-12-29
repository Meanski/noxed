import { describe, it, expect, vi, beforeEach } from 'vitest'

const saved = vi.hoisted(() => ({ hosts: [] as string[] }))
vi.mock('electron-store', () => ({
  default: class MockStore {
    get() { return saved.hosts }
    set(_key: string, value: string[]) { saved.hosts = value }
  },
}))
vi.mock('../rdpCertificates', () => ({
  hostKeyOf: (host: string, port: number) => `${host.toLowerCase()}:${port}`,
}))

import { connectGeometry, rememberDisplayControl, unscaledGeometry } from '../rdpDisplay'

const RETINA = { width: 2880, height: 1800, scale: 200 }

beforeEach(() => { saved.hosts = [] })

describe('unscaledGeometry', () => {
  it('asks for the same pane in unscaled, even pixels', () => {
    expect(unscaledGeometry(RETINA)).toEqual({ width: 1440, height: 900, scale: 100 })
    expect(unscaledGeometry({ width: 1922, height: 1000, scale: 150 })).toEqual({ width: 1282, height: 666, scale: 100 })
  })

  it('stays at or above the smallest desktop', () => {
    expect(unscaledGeometry({ width: 300, height: 300, scale: 300 })).toEqual({ width: 200, height: 200, scale: 100 })
  })
})

describe('connectGeometry', () => {
  it('asks a server for what the display needs until it is known not to scale', () => {
    expect(connectGeometry('old-pc', 3389, RETINA)).toEqual(RETINA)
    rememberDisplayControl('old-pc', 3389, false)
    expect(connectGeometry('OLD-PC', 3389, RETINA)).toEqual({ width: 1440, height: 900, scale: 100 })
    expect(connectGeometry('old-pc', 3390, RETINA)).toEqual(RETINA)
  })

  it('goes back to full resolution once the server supports it', () => {
    rememberDisplayControl('old-pc', 3389, false)
    rememberDisplayControl('old-pc', 3389, true)
    expect(connectGeometry('old-pc', 3389, RETINA)).toEqual(RETINA)
  })
})

describe('rememberDisplayControl', () => {
  it('forgets the oldest servers past its limit and keeps no duplicates', () => {
    for (let i = 0; i < 205; i++) rememberDisplayControl(`pc-${i}`, 3389, false)
    rememberDisplayControl('pc-204', 3389, false)
    expect(saved.hosts).toHaveLength(200)
    expect(saved.hosts[0]).toBe('pc-5:3389')
  })
})
