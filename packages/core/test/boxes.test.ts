import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { boxMark, boxOf, extractNote, getContent, noteToMarkdown } from '../src'

const el = (name: string, ...inside: (Y.XmlElement | string)[]) => {
  const e = new Y.XmlElement(name)
  e.insert(0, inside.map((x) => (typeof x === 'string' ? new Y.XmlText(x) : x)))
  return e
}
const p = (t: string) => el('paragraph', t)
const note = (...blocks: Y.XmlElement[]) => {
  const d = new Y.Doc()
  getContent(d).insert(0, blocks)
  return d
}

describe('coloured boxes', () => {
  it('knows the kinds, and the other words for them', () => {
    expect(boxMark('[!WARNING]')).toEqual({ kind: 'warning', label: 'Warning', length: 10 })
    expect(boxMark('[!danger]- Hot')).toEqual({ kind: 'warning', label: 'Danger', length: 11 })
    expect(boxMark('[!info] x')?.kind).toBe('note')
    for (const t of ['[!NOTES]', '[!quote]', 'see [!NOTE]', '[NOTE]', '!NOTE', '[!constructor]']) expect(boxMark(t)).toBeNull()
  })

  it('is written as GitHub does, its blocks kept apart and inside', () => {
    const d = note(p('T'), el('blockquote', p('[!WARNING] Hot'), p('one'), p('two'), el('heading', 'H'), el('bulletList', el('listItem', p('a')), el('listItem', p('b')))))
    expect(noteToMarkdown(d)).toBe('T\n\n> [!WARNING] Hot\n> one\n>\n> two\n>\n> # H\n>\n> - a\n> - b\n')
    expect(noteToMarkdown(note(p('T'), el('blockquote', p('[!NOTE]'), el('bulletList', el('listItem', p('a'))))))).toBe('T\n\n> [!NOTE]\n>\n> - a\n')
  })

  it('leaves other quotes as they were', () => {
    const d = note(p('T'), el('blockquote', p('one'), p('two')))
    expect(noteToMarkdown(d)).toBe('T\n\n> one\n> two\n')
    expect(boxOf(getContent(d).get(1) as Y.XmlElement)).toBeNull()
  })

  it('is found and previewed by its name, not its mark', () => {
    expect(extractNote(note(p('T'), el('blockquote', p('[!WARNING]'), p('hot')))).text).toBe('T\nWarning\nhot')
    expect(extractNote(note(el('blockquote', p('[!TIP] Salt'), p('first')))).title).toBe('Tip: Salt')
    const broken = el('paragraph', '[!WARNING]', el('hardBreak'), 'Keep a lid near')
    expect(extractNote(note(p('T'), el('blockquote', broken))).text).toBe('T\nWarning\nKeep a lid near')
  })
})
