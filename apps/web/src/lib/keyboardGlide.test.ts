// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { expectedKeyboard, lowestAbove, rememberKeyboard, scrollNeeded } from './keyboardGlide'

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
  it('keeps less room above the keyboard when there is little (a phone on its side)', () => {
    expect(lowestAbove(494, 150, 30)).toBe(422)
    // half under the bar, with 80 between it and the keyboard: down into view
    const to = lowestAbove(180, 100, 30)
    expect(to).toBe(130)
    expect(scrollNeeded(80, 110, 100, to)).toBe(-20)
    // too tall to fit: up to the keyboard, never behind it
    expect(lowestAbove(180, 100, 160)).toBe(172)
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
