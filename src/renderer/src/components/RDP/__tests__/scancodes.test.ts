import { describe, it, expect } from 'vitest'
import { keyCommand, PASTE_CHORD, scancodeFor } from '../scancodes'

describe('keyCommand', () => {
  it('formats key down/up commands with the extended flag', () => {
    expect(keyCommand(true, scancodeFor('KeyA')!)).toBe('kd 30 0')
    expect(keyCommand(false, scancodeFor('ArrowUp')!)).toBe('ku 72 1')
  })
})

describe('PASTE_CHORD', () => {
  it('presses and releases Ctrl+V in order', () => {
    expect(PASTE_CHORD).toEqual(['kd 29 0', 'kd 47 0', 'ku 47 0', 'ku 29 0'])
  })
})
