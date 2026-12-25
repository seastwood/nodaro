// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { expectedKeyboard, rememberKeyboard, scrollNeeded } from './keyboardGlide'

beforeEach(() => localStorage.clear())

describe('gliding with the keyboard', () => {
  it('scrolls no further than needed', () => {
    expect(scrollNeeded(200, 300, 100, 400)).toBe(0)
    expect(scrollNeeded(600, 700, 100, 400)).toBe(300)
    expect(scrollNeeded(40, 90, 100, 400)).toBe(-60)
    // taller than the room there is: its top stays in view
    expect(scrollNeeded(300, 900, 100, 400)).toBe(200)
    expect(scrollNeeded(100, 900, 100, 400)).toBe(0)
  })
  it('knows how tall the keyboard was, for each way the screen is held', () => {
    expect(expectedKeyboard(400, 800)).toBe(360)
    rememberKeyboard(400, 336)
    expect(expectedKeyboard(400, 800)).toBe(336)
    expect(expectedKeyboard(800, 400)).toBe(220)
    // (a height that can't be right on this screen)
    expect(expectedKeyboard(400, 380)).toBe(209)
  })
})
