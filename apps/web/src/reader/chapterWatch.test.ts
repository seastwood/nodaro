import { describe, expect, it } from 'vitest'
import { ChapterWatch, chaptersOf, type Seen } from './chapterWatch'
import type { TocItem } from './foliate/view.js'

const item = (label: string, href: string, subitems?: TocItem[]) => ({ label, href, subitems }) as TocItem
const BOOK = [
  item('Title Page', 't.xhtml'),
  item('Part One', 'p1.xhtml', [
    item('1. The storm', 'c1.xhtml', [item('Wind', 'c1.xhtml#a'), item('Rain', 'c1.xhtml#b')]),
    item('2. The keeper', 'c2.xhtml'),
  ]),
  item('Part Two', 'p2.xhtml', [item('3. The light', 'c3.xhtml')]),
  item('Notes', 'n.xhtml'),
]
const PAGE = 2

/** reads on from page to page, `ms` on each; what was offered */
function reading(toc = BOOK) {
  const w = new ChapterWatch(toc)
  let time = 0
  const see = (at: number | undefined, from: number, how: Seen['how'] = 'turned', ms = 60_000, end = false) => w.see({ toc: at, from, to: from + PAGE, end, how }, (time += ms))?.label ?? null
  return { w, see }
}

describe('the chapters of a book', () => {
  it('are in its parts; sections belong to their chapter', () => {
    //                          title p1 1 wind rain 2 p2 3 notes
    expect(chaptersOf(BOOK)).toEqual([0, 1, 2, 2, 2, 5, 6, 7, 8])
  })
  it('the first one can share its part’s file', () => {
    expect(chaptersOf([item('Eins', 'p.xhtml', [item('A', 'p.xhtml#a'), item('B', 'b.xhtml')]), item('Part 2', 'q.xhtml', [item('C', 'q.xhtml#c'), item('D', 'q.xhtml#d')])])).toEqual([0, 1, 2, 3, 4, 5])
  })
  it('a Kindle book has no files to go by', () => {
    expect(chaptersOf([item('Part 1', 'kindle:pos:1', [item('One', 'kindle:pos:2', [item('a', 'kindle:pos:3')])]), item('Two', 'kindle:pos:4', [item('b', 'kindle:pos:5')])])).toEqual([0, 1, 1, 3, 3])
  })
})

describe('a chapter that was read', () => {
  it('is told once you turn to the next one, not for its sections, a part or a title page', () => {
    const { see } = reading()
    see(0, 0, 'opened')
    expect([see(1, 2), see(1, 3), see(2, 4), see(2, 6), see(3, 8), see(4, 10), see(4, 12)]).toEqual(Array(7).fill(null))
    expect(see(5, 14)).toBe('1. The storm')
    see(5, 16)
    see(5, 18)
    expect(see(6, 20)).toBe('2. The keeper')
    // back and on again: not twice
    see(5, 18)
    see(5, 19)
    expect(see(6, 20)).toBeNull()
  })
  it('counts when the rest was read another day', () => {
    const { see } = reading()
    see(5, 18, 'opened')
    expect(see(6, 20)).toBe('2. The keeper')
  })
  it('not when it was gone past: in Contents, leafing, or a step back and on', () => {
    const a = reading()
    a.see(2, 4, 'opened')
    a.see(4, 12)
    expect(a.see(5, 14, 'jumped')).toBeNull()
    a.see(4, 13)
    expect(a.see(5, 14)).toBeNull()
    const b = reading()
    b.see(2, 4, 'opened')
    for (const from of [6, 8, 10, 12]) b.see(2, from, 'turned', 300)
    expect(b.see(5, 14, 'turned', 300)).toBeNull()
  })
  it('the last one: on the last page', () => {
    const { see } = reading([item('One', '1'), item('Two', '2')])
    see(1, 10, 'jumped')
    see(1, 12)
    expect(see(1, 14, 'turned', 60_000, true)).toBe('Two')
  })
})
