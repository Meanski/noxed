import { describe, it, expect } from 'vitest'
import { desktopSizeFor, displaySize, fitSize, scaleFactorFor } from '../rdpLayout'

describe('desktopSizeFor', () => {
  it('asks for physical pixels, rounded down to even numbers', () => {
    expect(desktopSizeFor(1001, 701, 1)).toEqual({ width: 1000, height: 700 })
    expect(desktopSizeFor(800, 600, 2)).toEqual({ width: 1600, height: 1200 })
    expect(desktopSizeFor(333.7, 250.2, 1.5)).toEqual({ width: 500, height: 374 })
  })

  it('clamps to the desktop bounds the sidecar accepts', () => {
    expect(desktopSizeFor(50, 50, 1)).toEqual({ width: 200, height: 200 })
    expect(desktopSizeFor(5000, 5000, 2)).toEqual({ width: 7680, height: 7680 })
  })

  it('treats a missing or bogus device pixel ratio as 1', () => {
    expect(desktopSizeFor(800, 600, 0)).toEqual({ width: 800, height: 600 })
    expect(desktopSizeFor(800, 600, Number.NaN)).toEqual({ width: 800, height: 600 })
  })

  it('returns null for a pane with no size (hidden or not laid out)', () => {
    expect(desktopSizeFor(0, 600, 1)).toBeNull()
    expect(desktopSizeFor(800, 0, 1)).toBeNull()
  })
})

describe('fitSize', () => {
  it('scales a desktop down to fit, keeping its aspect ratio', () => {
    expect(fitSize({ width: 800, height: 800 }, { width: 1600, height: 900 })).toEqual({ width: 800, height: 450 })
  })

  it('scales a desktop up to fill the limiting side', () => {
    expect(fitSize({ width: 1000, height: 400 }, { width: 400, height: 200 })).toEqual({ width: 800, height: 400 })
  })

  it('is the pane itself when the session matches it at the device pixel ratio', () => {
    expect(fitSize({ width: 800, height: 600 }, { width: 1600, height: 1200 })).toEqual({ width: 800, height: 600 })
  })

  it('returns null when either size is empty', () => {
    expect(fitSize({ width: 0, height: 600 }, { width: 800, height: 600 })).toBeNull()
    expect(fitSize({ width: 800, height: 600 }, { width: 0, height: 0 })).toBeNull()
  })
})

describe('scaleFactorFor', () => {
  it.each([
    [1, 100],
    [1.25, 125],
    [2, 200],
    [3, 300],
    [1.4, 125], // between steps: the one below
    [1.9999, 200], // rounding in the ratio itself
  ])('turns a ratio of %f into %i percent', (dpr, scale) => {
    expect(scaleFactorFor(dpr)).toBe(scale)
  })

  it('stays within what the protocol allows', () => {
    expect(scaleFactorFor(0.5)).toBe(100)
    expect(scaleFactorFor(8)).toBe(500)
    expect(scaleFactorFor(Number.NaN)).toBe(100)
  })
})

describe('displaySize', () => {
  it('draws a desktop made for the pane pixel for pixel, not stretched over the odd one', () => {
    expect(displaySize({ width: 900.5, height: 601 }, { width: 1800, height: 1202 }, 2)).toEqual({ width: 900, height: 601 })
    expect(displaySize({ width: 1001, height: 701 }, { width: 1000, height: 700 }, 1)).toEqual({ width: 1000, height: 700 })
  })

  it('fits any other desktop to the pane', () => {
    expect(displaySize({ width: 900, height: 600 }, { width: 900, height: 600 }, 2)).toEqual({ width: 900, height: 600 })
    expect(displaySize({ width: 100, height: 100 }, { width: 200, height: 200 }, 1)).toEqual({ width: 100, height: 100 })
  })
})
