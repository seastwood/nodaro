import { describe, expect, it } from 'vitest'
import { pageSlid, putBack } from './keyboardHold'

describe('the page slid by iOS', () => {
  it('is followed while the keyboard is up', () => expect(pageSlid(240, 416, 812)).toBe(240))
  it('is not believed once the whole screen shows again', () => expect(pageSlid(240, 812, 812)).toBe(0))
  it('is never more than the keyboard covers', () => expect(pageSlid(500, 416, 812)).toBe(396))
  it('is never upwards', () => expect(pageSlid(-3, 416, 812)).toBe(0))
})

describe('holding your place', () => {
  it('scrolls by as much as it moved', () => {
    expect(putBack(300, 696)).toBe(396)
    expect(putBack(300, 280)).toBe(-20)
  })
  it('leaves it when it stayed, or is gone', () => {
    expect(putBack(300, 300.4)).toBe(0)
    expect(putBack(300, null)).toBe(0)
  })
})
