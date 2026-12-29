import { keyCommand, PASTE_CHORD, scancodeFor, type Scancode } from './scancodes'

// Turns pointer and keyboard events into the sidecar's input commands (see
// sidecar.c), and keeps track of what is held down in the session so that
// nothing stays pressed there when its release happens somewhere else.

type Point = readonly [x: number, y: number]

/** The parts of a mouse or keyboard event that tell which modifiers and locks are on. */
export interface ModifierState {
  shiftKey: boolean
  ctrlKey: boolean
  altKey: boolean
  getModifierState: (key: 'AltGraph' | 'CapsLock' | 'NumLock' | 'ScrollLock') => boolean
}

export interface KeyEvent extends ModifierState {
  code: string
}

// Browser wheel deltas are pixels for most devices; one physical mouse-wheel
// notch is ~100px in Chromium. Trackpads emit many small deltas, so we
// accumulate and only send a 120-unit RDP notch per WHEEL_NOTCH_PX scrolled.
const WHEEL_NOTCH_PX = 100
// WheelEvent.deltaMode → pixels per unit (0=pixel, 1=line, 2=page).
const WHEEL_MODE_PX = [1, 40, 300]
// The bits of MouseEvent.buttons are left, right, middle, back and forward: the
// order of the sidecar's button numbers.
const BUTTON_COUNT = 5
const LOCK_KEYS: ReadonlySet<string> = new Set(['CapsLock', 'NumLock', 'ScrollLock'])
const MODIFIER_CODE = /^(?:Shift|Control|Alt)(?:Left|Right)$/

export class RdpInput {
  // Pointer moves fire far faster than they are worth sending.
  private moveRaf = 0
  private pendingMove: Point | null = null
  private position: Point = [0, 0]
  private heldButtons = 0
  private wheel = 0
  private readonly heldKeys = new Map<string, Scancode>()
  /** Lock keys as last sent; null until sent, or when the session may have changed them. */
  private locks: number | null = null

  constructor(
    private readonly send: (line: string) => void,
    private readonly isMac: boolean,
  ) {}

  // --- pointer ---------------------------------------------------------------

  /** `buttons` only counts while a button pressed on the desktop is held: a drag
   *  that started elsewhere in the window must not press anything here. */
  pointerMove(at: Point, buttons: number): void {
    // Pressing a second button during a drag arrives as a move.
    if (this.heldButtons && buttons !== this.heldButtons) {
      this.pointerButtons(at, buttons)
      return
    }
    this.pendingMove = at
    if (this.moveRaf) return
    this.moveRaf = requestAnimationFrame(() => {
      this.moveRaf = 0
      if (this.pendingMove) this.moveTo(this.pendingMove)
    })
  }

  /** Sends the buttons that changed, with the pointer already in place. */
  pointerButtons(at: Point, buttons: number): void {
    this.moveTo(at)
    for (let button = 0; button < BUTTON_COUNT; button++) {
      const bit = 1 << button
      if ((buttons & bit) === (this.heldButtons & bit)) continue
      this.send(`${buttons & bit ? 'md' : 'mu'} ${at[0]} ${at[1]} ${button}`)
    }
    this.heldButtons = buttons & ((1 << BUTTON_COUNT) - 1)
  }

  /** The pointer was taken away mid-press; its release will never arrive. */
  releaseButtons(): void {
    if (this.heldButtons) this.pointerButtons(this.pendingMove ?? this.position, 0)
  }

  scroll(at: Point, deltaY: number, deltaMode: number): void {
    this.wheel += deltaY * (WHEEL_MODE_PX[deltaMode] ?? 1)
    if (Math.abs(this.wheel) >= WHEEL_NOTCH_PX) this.moveTo(at)
    // RDP: positive rotation = wheel-up; browser deltaY is positive scrolling down.
    while (Math.abs(this.wheel) >= WHEEL_NOTCH_PX) {
      const down = this.wheel > 0
      this.wheel += down ? -WHEEL_NOTCH_PX : WHEEL_NOTCH_PX
      this.send(`mw ${at[0]} ${at[1]} ${down ? -120 : 120}`)
    }
  }

  // Replaces any move still waiting for its animation frame, which would
  // otherwise pull the pointer back after a click.
  private moveTo(at: Point): void {
    this.pendingMove = null
    if (at[0] === this.position[0] && at[1] === this.position[1]) return
    this.position = at
    this.send(`mv ${at[0]} ${at[1]}`)
  }

  // --- keyboard --------------------------------------------------------------

  /** Whether the session takes the key; other keys keep their local meaning. */
  keyDown(e: KeyEvent): boolean {
    this.syncModifiers(e)
    // Lock keys are sent as states instead: macOS reports only half of their
    // presses, and pressing one in the session would undo the state just sent.
    if (LOCK_KEYS.has(e.code)) return true
    const scancode = scancodeFor(e.code)
    if (!scancode) return false
    this.heldKeys.set(e.code, scancode)
    this.send(keyCommand(true, scancode))
    return true
  }

  // Released even if Cmd went down in between — otherwise the key stays held
  // on the remote until blur.
  keyUp(e: KeyEvent): boolean {
    if (LOCK_KEYS.has(e.code)) {
      this.syncModifiers(e)
      return true
    }
    const scancode = this.heldKeys.get(e.code)
    if (!scancode) return false
    this.heldKeys.delete(e.code)
    this.send(keyCommand(false, scancode))
    return true
  }

  releaseKeys(): void {
    for (const scancode of this.heldKeys.values()) this.send(keyCommand(false, scancode))
    this.heldKeys.clear()
  }

  /**
   * Brings the session in line with the real keyboard: its lock keys, and any
   * modifier whose release was never reported (a system shortcut or dialog took it).
   */
  syncModifiers(e: ModifierState): void {
    // Windows reports AltGr as Ctrl+Alt keys but leaves both flags off.
    const altGraph = e.getModifierState('AltGraph')
    this.releaseUnless(e.shiftKey, 'Shift')
    this.releaseUnless(e.ctrlKey || altGraph, 'Control')
    this.releaseUnless(e.altKey || altGraph, 'Alt')

    // Macs have no Num Lock: their keypads always type digits.
    const locks =
      (e.getModifierState('ScrollLock') ? 1 : 0) |
      (this.isMac || e.getModifierState('NumLock') ? 2 : 0) |
      (e.getModifierState('CapsLock') ? 4 : 0)
    if (locks === this.locks) return
    this.locks = locks
    this.send(`ks ${locks}`)
  }

  private releaseUnless(active: boolean, modifier: 'Shift' | 'Control' | 'Alt'): void {
    if (active) return
    for (const code of [`${modifier}Left`, `${modifier}Right`]) {
      const scancode = this.heldKeys.get(code)
      if (!scancode) continue
      this.heldKeys.delete(code)
      this.send(keyCommand(false, scancode))
    }
  }

  /**
   * Cmd went down: macOS stops reporting key releases while it is held, so
   * whatever is typed in the session is let go of now.
   */
  releaseTypedKeys(): void {
    for (const [code, scancode] of this.heldKeys) {
      if (MODIFIER_CODE.test(code)) continue
      this.heldKeys.delete(code)
      this.send(keyCommand(false, scancode))
    }
  }

  /** Pastes in the session, unless the user's own Ctrl+V already did. */
  paste(): void {
    if (this.heldKeys.has('KeyV')) return
    for (const line of PASTE_CHORD) this.send(line)
  }

  // --- focus -----------------------------------------------------------------

  /** Focus came back: the lock keys may have changed meanwhile, on either side. */
  resume(): void {
    this.locks = null
  }

  /** Focus left: nothing may stay pressed in the session. */
  releaseAll(): void {
    this.releaseButtons()
    this.releaseKeys()
    this.wheel = 0
  }

  dispose(): void {
    if (this.moveRaf) cancelAnimationFrame(this.moveRaf)
    this.moveRaf = 0
    this.pendingMove = null
  }
}
