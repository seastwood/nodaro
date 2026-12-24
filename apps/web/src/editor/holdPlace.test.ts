// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { Schema } from '@tiptap/pm/model'
import { holdWhile, sameLine, staying } from './holdPlace'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    taskList: { group: 'block', content: 'taskItem+' },
    taskItem: { content: 'block+' },
    text: {},
  },
})
const p = (text: string) => schema.node('paragraph', null, text ? [schema.text(text)] : [])
const item = (...kids: ReturnType<typeof p>[]) => schema.node('taskItem', null, kids)
const list = (...items: ReturnType<typeof p>[]) => schema.node('taskList', null, items)
const posOf = (doc: ReturnType<typeof p>, text: string) => {
  let at = -1
  doc.descendants((n, pos) => {
    if (at < 0 && n.type.name === 'taskItem' && n.firstChild!.textContent === text) at = pos
    return at < 0
  })
  return at
}

describe('holding your place', () => {
  it('what stays: the other items and blocks, the rest of an item with a leaving one in it, not the Put away line', () => {
    const doc = schema.node('doc', null, [p('title'), list(item(p('a')), item(p('b'), list(item(p('b1')), item(p('b2')))), item(p('c'))), p('📦 Put away: Thu'), p('end')])
    expect(staying(doc, [posOf(doc, 'a'), posOf(doc, 'b1')]).map((b) => b.node.textContent)).toEqual(['title', 'b', 'b2', 'c', 'end'])
    for (const b of staying(doc, [])) expect(doc.nodeAt(b.pos)).toBe(b.node)
  })

  it('finds a line again in the changed note, also when others are just like it', () => {
    const note = (...lines: string[]) => staying(schema.node('doc', null, lines.map(p)))
    const at = (from: string[], i: number, to: string[]) => sameLine(note(...from), i, note(...to))
    const all = ['', 'a', '', 'b', '', 'c']
    all.forEach((_, i) => expect(at(all, i, all)).toBe(i))
    // Undo: something comes back in between
    expect(at(all, 4, ['', 'a', '', 'x', '', 'b', '', 'c'])).toBe(6)
    expect(at(all, 2, ['', 'a', '', 'x', '', 'b', '', 'c'])).toBe(2)
    // …in two places
    expect(at(['a', 'b', 'c'], 1, ['a', 'x', 'b', 'y', 'c'])).toBe(2)
    expect(at(all, 3, ['', 'a', ''])).toBe(-1)
  })

  it('scrolls back by as much as it moved, and lets go once you scroll yourself', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f))
    vi.stubGlobal('cancelAnimationFrame', () => (frames.length = 0))
    const el = document.body.appendChild(document.createElement('div'))
    let top = 0
    let y = 5000
    Object.defineProperty(el, 'scrollTop', { get: () => top, set: (v: number) => (top = v) })
    top = 4700
    holdWhile(el, () => y - top, () => (y = 1000))
    expect(y - top).toBe(300)
    y = 1100 // a picture above it loaded
    frames.shift()!(0)
    expect(y - top).toBe(300)
    window.dispatchEvent(new Event('wheel'))
    expect(frames).toEqual([])
    vi.unstubAllGlobals()
  })
})
