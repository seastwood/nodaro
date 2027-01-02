import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { SLIDE_LAYOUTS, boxLine, boxMark, boxOf, extractNote, getContent, noteToMarkdown } from '../src'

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
    for (const t of ['[!quote]', 'see [!NOTE]', '[NOTE]', '!NOTE', '[!constructor]']) expect(boxMark(t)).toBeNull()
  })

  it('knows what is for the speaker, and a layout by its name', () => {
    expect(boxMark('[!NOTES] Slowly')).toEqual({ kind: 'notes', label: 'Speaker notes', length: 9 })
    expect(boxMark('[!slide]  Two  Columns ')).toEqual({ kind: 'slide', label: 'Slide layout: Two columns', length: 23, layout: 'columns' })
    expect(boxMark('[!SLIDE] upside down')?.layout).toBe('auto')
    for (const { layout } of SLIDE_LAYOUTS) expect(boxMark(boxLine('slide', layout))?.layout).toBe(layout)
  })

  it('formatted, is an ordinary quote, but what is for the speaker stays so', () => {
    const bold = (t: string, from: number, n: number) => {
      const x = new Y.XmlText(t)
      const line = new Y.XmlElement('paragraph')
      line.insert(0, [x])
      const d = note(p('T'), el('blockquote', line))
      x.format(from, n, { bold: {} })
      return boxOf(getContent(d).get(1) as Y.XmlElement)?.kind
    }
    expect(bold('[!TIP] x', 0, 8)).toBeUndefined()
    expect(bold('[!NOTES] x', 0, 10)).toBe('notes')
    expect(bold('[!NOTES] x', 0, 4)).toBe('notes')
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
    // (what's for the speaker is found, but isn't the note's first words)
    const talk = extractNote(note(el('blockquote', p('[!NOTES]'), p('say hi')), p('T'), el('blockquote', p('[!SLIDE] two columns'), p('seen')), p('end')))
    expect(talk).toMatchObject({ title: 'T', snippet: 'seen end' })
    expect(talk.text).toContain('say hi')
    // (a file ends no line of its own)
    const file = (original: boolean) => {
      const e = el('file')
      e.setAttribute('name', 'private.pdf')
      if (original) e.setAttribute('original', 'true')
      return e
    }
    for (const original of [true, false]) {
      const x = extractNote(note(p('T'), el('blockquote', p('[!NOTES]'), file(original)), p('open')))
      expect(x).toMatchObject({ title: 'T', snippet: 'open' })
      expect(x.text.split('\n')).toContain('private.pdf')
    }
    const broken = el('paragraph', '[!WARNING]', el('hardBreak'), 'Keep a lid near')
    expect(extractNote(note(p('T'), el('blockquote', broken))).text).toBe('T\nWarning\nKeep a lid near')
  })
})
