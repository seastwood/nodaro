import { expect, it } from 'vitest'
import { cutSlides } from './slides'

const p = (text?: string) => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) })
const h = (text: string) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] })
const line = { type: 'horizontalRule' }

it('starts a slide at each heading, with a short beginning on the title’s', () => {
  expect(cutSlides([p('By Alex'), p(), h('One'), p('a'), h('Two'), h('Under two'), p('b')])).toEqual({ intro: [p('By Alex')], slides: [[h('One'), p('a')], [h('Two'), h('Under two'), p('b')]] })
})
it('goes by dividers when there are any', () => {
  expect(cutSlides([h('One'), p('a'), h('Still one'), line, p('Two'), line, p(), line]).slides).toEqual([[h('One'), p('a'), h('Still one')], [p('Two')]])
})
it('keeps a note without either on one slide, and an empty one on none', () => {
  expect(cutSlides([p('a'), p('b')])).toEqual({ intro: [], slides: [[p('a'), p('b')]] })
  expect(cutSlides([p(), p()])).toEqual({ intro: [], slides: [] })
})
it('a long beginning is a slide of its own', () => {
  expect(cutSlides([p('x'.repeat(300)), h('One')]).slides).toHaveLength(2)
})
