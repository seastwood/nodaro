import { describe, expect, it } from 'vitest'
import { inOrder, pairPages } from './foliate/spreads.js'

type Page = { n: number; pageSpread?: string; hidden?: boolean }
const pages = (count: number, spreads: Record<number, string> = {}): Page[] => Array.from({ length: count }, (_, n) => ({ n, pageSpread: spreads[n] }))
const shown = (list: Page[], o: Parameters<typeof pairPages<Page>>[1] = {}) => pairPages(list, o).map((s) => inOrder(s, o.rtl).map((p) => p.n).join('+'))

describe('pages side by side', () => {
  it('the cover by itself, then two at a time', () => {
    expect(shown(pages(6))).toEqual(['0', '1+2', '3+4', '5'])
    expect(shown(pages(6), { rtl: true })).toEqual(['0', '1+2', '3+4', '5'])
    expect(pairPages(pages(3))[1]).toMatchObject({ left: { n: 1 }, right: { n: 2 } })
    expect(pairPages(pages(3), { rtl: true })[1]).toMatchObject({ right: { n: 1 }, left: { n: 2 } })
  })
  it('one at a time', () => {
    expect(shown(pages(3), { alone: true })).toEqual(['0', '1', '2'])
  })
  it('a wide picture by itself, and pairs afresh after it', () => {
    const list = pages(8)
    expect(shown(list, { wide: new Set([list[2]]) })).toEqual(['0', '1', '2', '3+4', '5+6', '7'])
    expect(shown(list, { wide: new Set([list[2], list[3]]) })).toEqual(['0', '1', '2', '3', '4+5', '6+7'])
    expect(shown(list, { wide: new Set([list[0]]) })).toEqual(['0', '1+2', '3+4', '5+6', '7'])
  })
  it('from a page on', () => {
    expect(shown(pages(7), { from: 3 })).toEqual(['3+4', '5+6'])
    expect(shown(pages(7), { from: 3, rtl: true })).toEqual(['3+4', '5+6'])
  })
  it('a page without a partner is in the middle of a comic', () => {
    expect(pairPages(pages(2), { centered: true })).toEqual([{ center: { n: 0 } }, { center: { n: 1 } }])
    expect(pairPages(pages(1))).toEqual([{ right: { n: 0 } }])
  })
  it('a file that isn’t a page is passed over', () => {
    const list = pages(6).map((p) => ({ ...p, hidden: p.n < 2 }))
    expect(shown(list)).toEqual(['2', '3+4', '5'])
    expect(shown(list, { alone: true })).toEqual(['2', '3', '4', '5'])
  })
  it('as the book says', () => {
    expect(shown(pages(5, { 0: 'center', 1: 'right', 2: 'left', 3: 'right', 4: 'center' }))).toEqual(['0', '1', '2+3', '4'])
  })
})
