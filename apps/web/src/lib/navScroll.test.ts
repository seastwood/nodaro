import { describe, expect, it } from 'vitest'
import { navScroll } from './navScroll'

/** scroll `el` by `step` px every 16ms, and collect what the bar is told */
function scroller() {
  const scrolled = navScroll()
  const el = {}
  let top = 1000
  let at = 0
  scrolled(el, top, at)
  return (step: number, times: number) => Array.from({ length: times }, () => scrolled(el, (top += step), (at += 16)))
}

describe('navScroll', () => {
  it('shrinks on scrolling down', () => {
    expect(scroller()(5, 10)).toContain('shrink')
  })

  it('stays put while scrolling up slowly, however far', () => {
    expect(scroller()(-4, 200)).not.toContain('grow')
  })

  it('grows once a scroll up gets quick', () => {
    const scroll = scroller()
    expect(scroll(-3, 40)).not.toContain('grow')
    expect(scroll(-20, 8)).toContain('grow')
  })

  it('needs some distance too', () => {
    expect(scroller()(-30, 2)).not.toContain('grow')
  })

  it('says when the top is reached, at any speed', () => {
    expect(scroller()(-2, 500)).toContain('top')
  })
})
