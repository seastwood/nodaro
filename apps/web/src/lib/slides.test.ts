import { describe, expect, it } from 'vitest'
import type { JSONContent } from '@tiptap/core'
import { columnSplit, cutSlides, layoutOf } from './slides'

const p = (text?: string): JSONContent => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) })
const h = (text: string) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] })
const line = { type: 'horizontalRule' }
const quote = (...content: JSONContent[]) => ({ type: 'blockquote', content })
const notes = (...t: string[]) => quote(p('[!NOTES]'), ...t.map(p))
const pic = { type: 'image', attrs: { attachmentId: 'a' } }
/** only what's on them */
const shown = (rest: JSONContent[]) => {
  const { intro, slides } = cutSlides(rest)
  return { intro: intro.nodes, slides: slides.map((s) => s.nodes) }
}

it('starts a slide at each heading, with a short beginning on the title’s', () => {
  expect(shown([p('By Alex'), p(), h('One'), p('a'), h('Two'), h('Under two'), p('b')])).toEqual({ intro: [p('By Alex')], slides: [[h('One'), p('a')], [h('Two'), h('Under two'), p('b')]] })
})
it('goes by dividers when there are any', () => {
  expect(shown([h('One'), p('a'), h('Still one'), line, p('Two'), line, p(), line]).slides).toEqual([[h('One'), p('a'), h('Still one')], [p('Two')]])
})
it('keeps a note without either on one slide, and an empty one on none', () => {
  expect(shown([p('a'), p('b')])).toEqual({ intro: [], slides: [[p('a'), p('b')]] })
  expect(shown([p(), p()])).toEqual({ intro: [], slides: [] })
  expect(shown([])).toEqual({ intro: [], slides: [] })
})
it('a long beginning is a slide of its own', () => {
  expect(cutSlides([p('x'.repeat(300)), h('One')]).slides).toHaveLength(2)
})

describe('speaker notes', () => {
  it('go with the slide they are on, never on it', () => {
    const { intro, slides } = cutSlides([p('By Alex'), notes('hello'), h('One'), p('a'), notes('say a', 'and b'), h('Two'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('x'), notes('deep')] }] }])
    expect(intro).toMatchObject({ nodes: [p('By Alex')], notes: [p('hello')] })
    expect(slides.map((s) => s.notes)).toEqual([[p('say a'), p('and b')], [p('deep')]])
    expect(JSON.stringify(slides.map((s) => s.nodes))).not.toMatch(/NOTES|say a|deep/)
  })
  it('before the first heading are the title’s; alone between dividers, the slide’s before', () => {
    expect(cutSlides([notes('hi'), h('One'), p('a')])).toMatchObject({ intro: { nodes: [], notes: [p('hi')] }, slides: [{ nodes: [h('One'), p('a')] }] })
    expect(cutSlides([p('a'.repeat(300)), line, notes('more'), line, p('b')]).slides.map((s) => s.notes)).toEqual([[p('more')], []])
  })
  it('stay off the slide when they are made bold', () => {
    const bold = { type: 'paragraph', content: [{ type: 'text', text: '[!NOTES]', marks: [{ type: 'bold' }] }] }
    expect(cutSlides([h('One'), p('a'), quote(bold, p('x'))]).slides[0]).toMatchObject({ nodes: [h('One'), p('a')], notes: [p('x')] })
  })
  it('keep what is on the first line with the mark', () => {
    expect(cutSlides([h('One'), quote(p('[!NOTES] Slowly'), p('x'))]).slides[0].notes).toEqual([p('Slowly'), p('x')])
  })
})

describe('layouts', () => {
  const of = (...rest: JSONContent[]) => layoutOf(cutSlides([h('H'), ...rest]).slides[0])
  it('are guessed from what is on the slide', () => {
    expect(of()).toBe('words')
    expect(of(p('a'))).toBe('plain')
    expect(of(pic)).toBe('picture')
    expect(of(p('a'), pic)).toBe('beside')
    expect(of(p('a'), pic, pic)).toBe('plain')
    expect(of(p('a'.repeat(700)), pic)).toBe('plain')
  })
  it('or chosen, under the heading or just over it', () => {
    expect(of(quote(p('[!SLIDE] big words')), p('a'), pic)).toBe('words')
    const { slides } = cutSlides([h('One'), p('a'), quote(p('[!SLIDE] two columns')), p(), h('Two'), p('b')])
    expect(slides.map((s) => s.layout)).toEqual(['auto', 'columns'])
    // (under a heading with nothing else, it's that one's)
    expect(cutSlides([h('One'), quote(p('[!SLIDE] two columns')), p(), h('Two'), p('b')]).slides.map((s) => s.layout)).toEqual(['columns', 'auto'])
    // (it doesn't come between a heading and the one under it)
    expect(cutSlides([h('One'), quote(p('[!SLIDE] two columns')), h('Under'), p('b')]).slides).toMatchObject([{ layout: 'columns', nodes: [h('One'), h('Under'), p('b')] }])
  })
  it('keep text written in the layout’s quote on the slide', () => {
    expect(cutSlides([h('One'), quote(p('[!SLIDE] two columns'), p('x'))]).slides[0].nodes).toEqual([h('One'), p('x')])
  })
  it('split two columns at the subheading nearest the middle', () => {
    expect(columnSplit([h('A'), p('aaaa'), h('B'), p('bbbb'), h('C')])).toBe(2)
    expect(columnSplit([p('a'), p('b')])).toBe(0)
  })
})

it('presents the first imported slide with its body and notes, without the original file', () => {
  const file = { type: 'file', attrs: { original: true, name: 'Talk.pptx' } }
  const { intro, slides } = cutSlides([file, pic, notes('hello'), line, h('Two'), line, h('Three')])
  expect(intro).toMatchObject({ nodes: [pic], notes: [p('hello')] })
  expect(slides.map(s => s.nodes)).toEqual([[h('Two')], [h('Three')]])
})
