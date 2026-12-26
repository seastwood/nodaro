import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { countWords, countingOf, createFolder, getContent, listFolders, noteWords, updateFolder, wordGoal } from '../src'

const el = (name: string, attrs: Record<string, string> = {}, ...inside: (Y.XmlElement | Y.XmlText)[]) => {
  const e = new Y.XmlElement(name)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
  e.insert(0, inside)
  return e
}
const words = (...parts: [string, object?][]) => {
  const x = new Y.XmlText()
  for (const [t, marks] of parts) x.insert(x.length, t, marks ?? {})
  return x
}

describe('counting words', () => {
  it('counts as a word processor does', () => {
    expect(countWords('')).toBe(0)
    expect(countWords('  It’s a well-known fact – isn’t it?  ')).toBe(6)
    expect(countWords('one—two…three--four * • -')).toBe(4)
    expect(countWords('In 1984, 3.5 miles')).toBe(4)
  })
  it('finds the words in languages without spaces', () => {
    expect(countWords('私は学生です。')).toBeGreaterThan(2)
    expect(countWords('Привет, мир')).toBe(2)
    expect(countWords('안녕하세요 세계')).toBe(2)
  })
  it('counts only what was typed in a note', () => {
    const d = new Y.Doc()
    getContent(d).insert(0, [
      el('paragraph', {}, words(['The title'])),
      el('paragraph', {}, words(['half', { bold: {} }], ['way there'])),
      el('bulletList', {}, el('listItem', {}, el('paragraph', {}, words(['one']))), el('listItem', {}, el('paragraph', {}, words(['two'])))),
      el('codeBlock', {}, words(['let x = 1'])),
      el('image', { alt: 'not counted' }),
      el('flashcards', { cards: '[{"front":"a","back":"b"}]', title: 'Deck' }),
      el('paragraph', {}, words(['see']), el('noteLink', { title: 'Ada Lovelace', noteId: 'n' })),
    ])
    d.getMap('transcripts').set('att:x', 'spoken words')
    expect(noteWords(d)).toBe(2 + 2 + 2 + 3)
    expect(noteWords(new Y.Doc())).toBe(0)
  })
  it('is hidden until switched on, and keeps its goal when hidden again', () => {
    const d = new Y.Doc()
    const id = createFolder(d, { name: 'Book' })
    const f = () => listFolders(d)[0]
    expect(countingOf(f())).toBeNull()
    updateFolder(d, id, { words: { goal: 50000 } })
    expect(countingOf(f())).toEqual({ goal: 50000 })
    updateFolder(d, id, { words: { goal: 50000, off: true } })
    expect(countingOf(f())).toBeNull()
    expect(f().words?.goal).toBe(50000)
    expect([wordGoal('abc'), wordGoal(-3), wordGoal('1200'), wordGoal(1e12)]).toEqual([null, null, 1200, 10_000_000])
  })
})
