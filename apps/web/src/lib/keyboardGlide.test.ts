// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { expectedKeyboard, followIn, lineTapped, lowestAbove, rememberKeyboard, scrollNeeded } from './keyboardGlide'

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
  it('follows what was tapped when the note changes above it', () => {
    const box = document.createElement('div')
    const line = box.appendChild(document.createElement('p'))
    document.body.append(box)
    let at = 1500
    box.getBoundingClientRect = () => ({ top: 100 }) as DOMRect
    line.getBoundingClientRect = () => ({ top: 100 + at - box.scrollTop }) as DOMRect
    let shown = true
    line.getClientRects = () => ({ length: shown ? 1 : 0 }) as DOMRectList
    box.scrollTop = 1000
    const moved = followIn(box, line)
    // scrolling isn't moving
    box.scrollTop = 1200
    expect(moved()).toBe(0)
    // something above it closed
    at -= 400
    expect(moved()).toBe(-400)
    // hidden (it's at 0 then), or gone
    shown = false
    at = 0
    expect(moved()).toBe(-400)
    line.remove()
    expect(moved()).toBe(-400)
    expect(followIn(box, null)()).toBe(0)
  })
  it('takes the nearest line for a tap beside or under the lines', () => {
    const note = document.createElement('div')
    note.innerHTML = '<p>a</p><ul><li><p>b</p></li><li><p>c</p></li></ul><p>d</p>'
    const place = (el: Element, top: number, bottom: number) => (el.getBoundingClientRect = () => ({ top, bottom, height: bottom - top }) as DOMRect)
    const [a, b, c, d] = note.querySelectorAll('p')
    const [one, two] = note.querySelectorAll('li')
    place(a, 0, 20)
    place(note.querySelector('ul')!, 30, 90)
    for (const el of [one, b]) place(el, 30, 50)
    for (const el of [two, c]) place(el, 60, 90)
    place(d, 100, 120)
    expect(lineTapped(note, 70)).toBe(c)
    expect(lineTapped(note, 900)).toBe(d)
    expect(lineTapped(a, 70)).toBe(a)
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
