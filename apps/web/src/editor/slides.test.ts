import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/sync', async () => {
  const Y = await import('yjs')
  return { sync: { workspace: { doc: new Y.Doc(), loaded: Promise.resolve() } } }
})
import { Boxes } from './boxes'
import { addSlideLayout, addSpeakerNotes, endSlide } from './slides'
import { splitTitle } from '../lib/printNote'
import { cutSlides } from '../lib/slides'

let made: Editor[] = []
afterEach(() => {
  made.forEach((e) => e.destroy())
  made = []
})
const p = (t = '') => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) })
const h = (t: string) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: t }] })
const line = { type: 'horizontalRule' }
/** an editor with the cursor in the words `at` (or in the empty line) */
const note = (content: object[], at = '') => {
  const e = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: [StarterKit.configure({ trailingNode: false }), Boxes], content: { type: 'doc', content } })
  made.push(e)
  let pos = -1
  e.state.doc.descendants((n, x) => void (n.isTextblock && pos < 0 && (at ? n.textContent.includes(at) : !n.content.size) && (pos = x + 1)))
  e.commands.setTextSelection(pos)
  return e
}
const blocks = (e: Editor) => JSON.parse(JSON.stringify(e.getJSON().content))
const slides = (e: Editor) => cutSlides(splitTitle(blocks(e)).rest).slides.map((s) => s.nodes)

describe('ending a slide', () => {
  it('puts a divider after the block, the cursor after it', () => {
    const e = note([p('T'), p('one'), p('two')], 'one')
    endSlide(e)
    expect(blocks(e)).toEqual([p('T'), p('one'), line, p('two')])
    expect(e.state.selection.$from.parent.textContent).toBe('two')
  })
  it('keeps the slides there were at headings', () => {
    const e = note([p('T'), h('A'), p('a1'), p('a2'), h('B'), h('b'), p('b1'), h('C')], 'a1')
    endSlide(e)
    expect(slides(e)).toEqual([[h('A'), p('a1')], [p('a2')], [h('B'), h('b'), p('b1')], [h('C')]])
  })
  it('on an empty line, goes before it; at the end, makes one', () => {
    const e = note([p('T'), h('A'), p('a'), p(), h('B'), p('b')])
    endSlide(e)
    expect(blocks(e)).toEqual([p('T'), h('A'), p('a'), line, p(), line, h('B'), p('b')])
    const end = note([p('T'), p('a')], 'a')
    endSlide(end)
    expect(blocks(end)).toEqual([p('T'), p('a'), line, p()])
  })
  it('doesn’t put two dividers together, nor one before the title', () => {
    const e = note([p('T'), p('a'), line, p('b')], 'a')
    endSlide(e)
    expect(blocks(e)).toEqual([p('T'), p('a'), line, p('b')])
    const t = note([p('T'), p('a')], 'T')
    endSlide(t)
    expect(blocks(t)).toEqual([p('T'), line, p('a')])
  })
})

describe('speaker notes', () => {
  const notes = (...inside: object[]) => ({ type: 'blockquote', content: [p('[!NOTES]'), ...inside] })
  it('leave the text the cursor is in on the slide, and come under it', () => {
    const e = note([p('T'), h('A'), p('a')], 'A')
    addSpeakerNotes(e)
    expect(blocks(e)).toEqual([p('T'), h('A'), notes(p()), p('a')])
    e.commands.insertContent('say')
    addSpeakerNotes(e)
    expect(blocks(e)).toEqual([p('T'), h('A'), notes(p('say')), p('a')])
    const q = note([p('T'), { type: 'blockquote', content: [p('said')] }], 'said')
    addSpeakerNotes(q)
    expect(blocks(q)).toEqual([p('T'), { type: 'blockquote', content: [p('said')] }, notes(p())])
  })
  it('take an empty line, or what is selected', () => {
    const e = note([p('T'), p('a'), p()])
    addSpeakerNotes(e)
    expect(blocks(e)).toEqual([p('T'), p('a'), notes(p())])
    const s = note([p('T'), p('a'), p('b')], 'a')
    s.commands.setTextSelection({ from: 4, to: 5 })
    addSpeakerNotes(s)
    expect(blocks(s)).toEqual([p('T'), notes(p('a')), p('b')])
  })
})

describe('a slide’s layout', () => {
  const mark = (t: string) => ({ type: 'blockquote', content: [p(`[!SLIDE] ${t}`)] })
  it('goes under the heading of the slide the cursor is on, once, and is chosen from its name', () => {
    const e = note([p('T'), h('A'), p('a'), h('B'), p('b1'), p('b2')], 'b2')
    addSlideLayout(e)
    addSlideLayout(e)
    expect(blocks(e)).toEqual([p('T'), h('A'), p('a'), h('B'), mark('automatic'), p('b1'), p('b2')])
    const choose = (to: string) => {
      const select = e.view.dom.querySelector<HTMLSelectElement>('.box-slide select')!
      select.value = to
      select.dispatchEvent(new Event('change'))
    }
    choose('columns')
    expect(blocks(e)[4]).toEqual(mark('two columns'))
    expect(e.view.dom.querySelector('.box-slide .box-name')!.firstChild!.textContent).toBe('Slide layout: Two columns')
    choose('')
    expect(blocks(e)).toEqual([p('T'), h('A'), p('a'), h('B'), p('b1'), p('b2')])
  })
  it('isn’t for the title’s slide', () => {
    const e = note([p('T'), p('By Alex'), h('A'), p('a')], 'By Alex')
    addSlideLayout(e)
    expect(blocks(e)).toHaveLength(4)
  })
  it('is left with Enter', () => {
    const e = note([p('T'), h('A'), mark('two columns'), p('a')], '[!SLIDE]')
    e.view.someProp('handleKeyDown', (f) => f(e.view, new KeyboardEvent('keydown', { key: 'Enter' })))
    expect(blocks(e)).toEqual([p('T'), h('A'), mark('two columns'), p(), p('a')])
  })
})
