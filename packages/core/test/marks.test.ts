import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { countMarks, getContent, noteDecks, textMarks, writeCards } from '../src'
import { addWord, changeCard, readWordBack, wordBack } from '../src/words'

const para = (doc: Y.Doc, ...parts: ([string, object?] | Y.XmlElement)[]) => {
  const p = new Y.XmlElement('paragraph')
  getContent(doc).push([p])
  for (const x of parts) {
    if (x instanceof Y.XmlElement) p.push([x])
    else {
      const t = new Y.XmlText()
      p.push([t])
      t.insert(0, x[0], (x[1] ?? {}) as Record<string, object>)
    }
  }
  return p
}
const yellow = { highlight: { color: 'var(--hl-yellow)' } }

describe('highlights in a note’s text', () => {
  it('are one passage over bold words and links, and two when their colours differ', () => {
    const doc = new Y.Doc()
    const link = new Y.XmlElement('noteLink')
    link.setAttribute('title', 'Moon')
    para(doc, ['Plain, '], ['the tide follows ', yellow], ['the ', { ...yellow, bold: {} }], link, [' twice a day', yellow], [' and so on', { 'highlight--ab12': { color: 'var(--hl-pink)' } }])
    para(doc, ['Next', yellow])
    expect(textMarks(doc)).toEqual([
      { text: 'the tide follows the Moon twice a day', color: 'var(--hl-yellow)', run: 'the tide follows' },
      { text: 'and so on', color: 'var(--hl-pink)', run: 'and so on' },
      { text: 'Next', color: 'var(--hl-yellow)', run: 'Next' },
    ])
  })
  it('are counted with those in books and the saved words', () => {
    const doc = new Y.Doc()
    para(doc, ['One', yellow])
    expect(countMarks(doc)).toEqual([1, 0])
    doc.getMap('highlights').set('h', { text: 'x' })
    addWord(doc, 'ebb', '')
    expect(countMarks(doc)).toEqual([2, 1])
  })
})

describe('saved words', () => {
  it('go in one deck of their own, each once however it is written', () => {
    const doc = new Y.Doc()
    const a = addWord(doc, 'Ephemeral', 'An ephemeral  joy.', { noteId: 'note00000001' })
    expect(a.added).toBe(true)
    expect(addWord(doc, 'ephemeral', 'Another one.')).toMatchObject({ added: false, deckId: a.deckId, card: { id: a.card.id } })
    addWord(doc, 'ebb', '')
    expect(noteDecks(doc)).toMatchObject([{ title: 'Words', words: true, cards: [{ front: 'Ephemeral', back: '“An ephemeral joy.”', src: { noteId: 'note00000001' } }, { front: 'ebb', back: '' }] }])
  })
  it('stay words in a renamed deck, and in one an older app took the mark from', () => {
    const doc = new Y.Doc()
    addWord(doc, 'ebb', '')
    const el = getContent(doc).get(0) as Y.XmlElement
    el.setAttribute('title', 'German')
    addWord(doc, 'flow', '')
    expect(noteDecks(doc)).toMatchObject([{ title: 'German', words: true, cards: [{}, {}] }])
    el.removeAttribute('words')
    expect(noteDecks(doc)[0].words).toBeUndefined()
    el.setAttribute('title', 'Words')
    expect(noteDecks(doc)[0].words).toBe(true)
  })
  it('start another deck when it is full', () => {
    const doc = new Y.Doc()
    const { deckId } = addWord(doc, 'ebb', '')
    ;(getContent(doc).get(0) as Y.XmlElement).setAttribute('cards', writeCards(Array.from({ length: 1000 }, (_, i) => ({ id: `c${i}`, front: `w${i}`, back: '' }))))
    const b = addWord(doc, 'flow', '')
    expect(b.added).toBe(true)
    expect(b.deckId).not.toBe(deckId)
    expect(noteDecks(doc)).toHaveLength(2)
  })
  it('keep the meaning and the sentence apart', () => {
    for (const [meaning, sentence] of [['short-lived', 'An ephemeral joy.'], ['', 'He said “no”.'], ['two\n\nparts', ''], ['', ''], ['a “quoted” one', 'Yes.']]) expect(readWordBack(wordBack(meaning, sentence))).toEqual({ meaning, sentence })
  })
  it('are changed and taken out one at a time', () => {
    const doc = new Y.Doc()
    const { deckId, card } = addWord(doc, 'ebb', 'The ebb.')
    addWord(doc, 'flow', '')
    expect(changeCard(doc, deckId, card.id, (c) => ({ ...c, back: 'going out' }))).toBe(true)
    expect(noteDecks(doc)[0].cards.map((c) => c.back)).toEqual(['going out', ''])
    expect(changeCard(doc, deckId, card.id, () => null)).toBe(true)
    expect(noteDecks(doc)[0].cards.map((c) => c.front)).toEqual(['flow'])
    expect(changeCard(doc, deckId, card.id, () => null)).toBe(false)
  })
})
