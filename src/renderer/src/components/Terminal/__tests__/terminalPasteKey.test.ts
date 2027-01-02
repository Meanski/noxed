import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { attachPasteKey, isPasteKey } from '../terminalPasteKey'

const ctrlV = { key: 'v', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false }

describe('isPasteKey', () => {
  it('is Ctrl+V on Windows, with caps lock too', () => {
    expect(isPasteKey(ctrlV, 'win32')).toBe(true)
    expect(isPasteKey({ ...ctrlV, key: 'V' }, 'win32')).toBe(true)
  })

  it('leaves ^V to the shell on other platforms', () => {
    expect(isPasteKey(ctrlV, 'linux')).toBe(false)
    expect(isPasteKey(ctrlV, 'darwin')).toBe(false)
  })

  it.each([
    ['plain v', { ctrlKey: false }],
    ['Ctrl+Shift+V, which already pastes', { shiftKey: true }],
    ['AltGr+V', { altKey: true }],
    ['Ctrl+C', { key: 'c' }],
  ])('is not %s', (_name, change) => {
    expect(isPasteKey({ ...ctrlV, ...change }, 'win32')).toBe(false)
  })
})

describe('attachPasteKey', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps xterm from handling the paste key and nothing else', () => {
    vi.stubGlobal('window', { api: { platform: 'win32' } })
    const attach = vi.fn()
    attachPasteKey({ attachCustomKeyEventHandler: attach } as unknown as Terminal)
    const handler = attach.mock.calls[0][0]
    expect(handler(ctrlV)).toBe(false)
    expect(handler({ ...ctrlV, key: 'c' })).toBe(true)
  })
})
