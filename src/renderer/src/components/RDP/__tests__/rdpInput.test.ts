import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { RdpInput, type KeyEvent } from '../rdpInput'

const LEFT = 1
const RIGHT = 2
const MIDDLE = 4
const BACK = 8
const FORWARD = 16

let frames: Array<() => void> = []
const runFrame = () => {
  const due = frames
  frames = []
  due.forEach((f) => f())
}

beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => { frames = [] })
})
afterEach(() => vi.unstubAllGlobals())

function setup(isMac = false) {
  const sent: string[] = []
  const input = new RdpInput((line) => sent.push(line), isMac)
  return { input, sent, take: () => sent.splice(0) }
}

/** A key event with the given modifiers and lock states on. */
function key(code: string, ...on: string[]): KeyEvent {
  return {
    code,
    shiftKey: on.includes('Shift'),
    ctrlKey: on.includes('Control'),
    altKey: on.includes('Alt'),
    getModifierState: (name) => on.includes(name),
  }
}

describe('pointer', () => {
  it('sends only the newest move of an animation frame', () => {
    const { input, take } = setup()
    input.pointerMove([1, 1], 0)
    input.pointerMove([2, 2], 0)
    input.pointerMove([3, 3], 0)
    expect(take()).toEqual([])
    runFrame()
    expect(take()).toEqual(['mv 3 3'])
  })

  it('moves to where a click happens first, and never back to an older move', () => {
    const { input, take } = setup()
    input.pointerMove([10, 10], 0)
    input.pointerButtons([20, 20], LEFT)
    expect(take()).toEqual(['mv 20 20', 'md 20 20 0'])
    runFrame()
    expect(take()).toEqual([])
  })

  it('scrolls where the pointer is', () => {
    const { input, take } = setup()
    input.pointerMove([10, 10], 0)
    input.scroll([30, 30], 100, 0)
    runFrame()
    expect(take()).toEqual(['mv 30 30', 'mw 30 30 -120'])
  })

  it('knows all five buttons', () => {
    const { input, take } = setup()
    for (const button of [LEFT, RIGHT, MIDDLE, BACK, FORWARD]) {
      input.pointerButtons([0, 0], button)
      input.pointerButtons([0, 0], 0)
    }
    expect(take().filter((l) => l.startsWith('md'))).toEqual(['md 0 0 0', 'md 0 0 1', 'md 0 0 2', 'md 0 0 3', 'md 0 0 4'])
  })

  it('sees a second button pressed and released during a drag, which arrive as moves', () => {
    const { input, take } = setup()
    input.pointerButtons([0, 0], LEFT)
    input.pointerMove([5, 5], LEFT | RIGHT)
    input.pointerMove([6, 6], LEFT)
    input.pointerButtons([6, 6], 0)
    expect(take()).toEqual(['md 0 0 0', 'mv 5 5', 'md 5 5 1', 'mv 6 6', 'mu 6 6 1', 'mu 6 6 0'])
  })

  it('does not press anything for a drag that started elsewhere', () => {
    const { input, take } = setup()
    input.pointerMove([5, 5], LEFT)
    runFrame()
    expect(take()).toEqual(['mv 5 5'])
  })

  it('releases held buttons where the pointer was last seen', () => {
    const { input, take } = setup()
    input.pointerButtons([0, 0], LEFT)
    input.pointerMove([8, 9], LEFT)
    input.releaseButtons()
    input.releaseButtons()
    runFrame()
    expect(take()).toEqual(['md 0 0 0', 'mv 8 9', 'mu 8 9 0'])
  })

  it('adds small wheel deltas up to whole notches', () => {
    const { input, take } = setup()
    input.scroll([0, 0], -60, 0)
    expect(take()).toEqual([])
    input.scroll([0, 0], -60, 0)
    expect(take()).toEqual(['mw 0 0 120'])
    input.scroll([0, 0], 8, 1) // 8 lines = 320px, less the 20 left over
    expect(take()).toEqual(['mw 0 0 -120', 'mw 0 0 -120', 'mw 0 0 -120'])
  })
})

describe('keyboard', () => {
  it('sends the lock state before the first key and again only when it changes', () => {
    const { input, take } = setup()
    input.keyDown(key('KeyA', 'NumLock'))
    input.keyUp(key('KeyA', 'NumLock'))
    input.keyDown(key('KeyA', 'NumLock', 'CapsLock'))
    expect(take()).toEqual(['ks 2', 'kd 30 0', 'ku 30 0', 'ks 6', 'kd 30 0'])
  })

  it('sends the lock state again after focus was away', () => {
    const { input, take } = setup()
    input.keyDown(key('KeyA'))
    input.keyUp(key('KeyA'))
    take()
    input.resume()
    input.keyDown(key('KeyA'))
    expect(take()).toEqual(['ks 0', 'kd 30 0'])
  })

  it('sends Caps Lock as a state, also when macOS reports only its release', () => {
    const { input, take } = setup(true)
    expect(input.keyDown(key('CapsLock', 'CapsLock'))).toBe(true)
    expect(input.keyUp(key('CapsLock'))).toBe(true)
    expect(take()).toEqual(['ks 6', 'ks 2']) // Num Lock is always on for a Mac
  })

  it('releases a modifier whose key-up never arrived', () => {
    const { input, take } = setup()
    input.keyDown(key('ShiftLeft', 'Shift'))
    input.keyDown(key('ControlRight', 'Shift', 'Control'))
    take()
    input.keyDown(key('KeyA'))
    expect(take()).toEqual(['ku 42 0', 'ku 29 1', 'kd 30 0'])
  })

  it('releases a stuck modifier before a click too', () => {
    const { input, take } = setup()
    input.keyDown(key('ControlLeft', 'Control'))
    take()
    input.syncModifiers(key(''))
    expect(take()).toEqual(['ku 29 0'])
  })

  it('keeps AltGr held, although Windows reports neither Ctrl nor Alt for it', () => {
    const { input, take } = setup()
    input.keyDown(key('ControlLeft', 'Control'))
    input.keyDown(key('AltRight', 'AltGraph'))
    input.keyDown(key('KeyQ', 'AltGraph'))
    expect(take()).toEqual(['ks 0', 'kd 29 0', 'kd 56 1', 'kd 16 0'])
  })

  it('lets go of typed keys, not modifiers, when Cmd goes down', () => {
    const { input, take } = setup(true)
    input.keyDown(key('ShiftLeft', 'Shift'))
    input.keyDown(key('KeyA', 'Shift'))
    take()
    input.releaseTypedKeys()
    expect(take()).toEqual(['ku 30 0'])
    input.releaseKeys()
    expect(take()).toEqual(['ku 42 0'])
  })

  it('leaves keys it has no scancode for to the app', () => {
    const { input, take } = setup()
    expect(input.keyDown(key('F24'))).toBe(false)
    expect(input.keyUp(key('F24'))).toBe(false)
    expect(take()).toEqual(['ks 0'])
  })
})

describe('losing focus', () => {
  it('releases every key and button exactly once', () => {
    const { input, take } = setup()
    input.pointerButtons([3, 4], LEFT)
    input.keyDown(key('ControlLeft', 'Control'))
    input.keyDown(key('KeyC', 'Control'))
    take()
    input.releaseAll()
    input.releaseAll()
    expect(take()).toEqual(['mu 3 4 0', 'ku 29 0', 'ku 46 0'])
    expect(input.keyUp(key('KeyC'))).toBe(false)
    expect(take()).toEqual([])
  })

  it('sends nothing more once disposed', () => {
    const { input, take } = setup()
    input.pointerMove([1, 1], 0)
    input.dispose()
    runFrame()
    expect(take()).toEqual([])
  })
})
