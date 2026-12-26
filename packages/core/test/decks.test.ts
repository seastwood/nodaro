import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { answerInNote, cardTimes, getContent, isNewCard, noteDecks, type Flashcard } from '../src'

const DAY = 86_400_000
const now = new Date(2026, 11, 26, 12).getTime()
function note(...decks: [string, Partial<Flashcard>[]][]) {
  const doc = new Y.Doc()
  for (const [id, cards] of decks) {
    const el = new Y.XmlElement('flashcards')
    el.setAttribute('deckId', id)
    el.setAttribute('title', `Deck ${id}`)
    el.setAttribute('cards', JSON.stringify(cards))
    // (one of them inside a quote)
    const quote = new Y.XmlElement('blockquote')
    if (id === 'b') quote.insert(0, [el])
    getContent(doc).push([id === 'b' ? quote : el])
  }
  return doc
}
const cards = (doc: Y.Doc, i: number) => noteDecks(doc)[i].cards

describe('decks in a note', () => {
  it('finds every deck, and when its cards are due', () => {
    const doc = note(['a', [{ id: '1', front: 'x', back: 'y' }]], ['b', [{ id: '1', front: 'p', back: 'q', box: 2, due: 5 }]])
    expect(noteDecks(doc).map((d) => d.title)).toEqual(['Deck a', 'Deck b'])
    expect(cardTimes(doc)).toEqual([0, 5])
  })
  it('saves an answer in its own deck, leaving the other cards alone', () => {
    const doc = note(['a', [{ id: '1', front: 'x', back: 'y' }]], ['b', [{ id: '1', front: 'p', back: 'q' }, { id: '2', front: 'r', back: 's', box: 3, due: 9 }]])
    expect(answerInNote(doc, 'b', { id: '1', front: 'p', back: 'q' }, 'good', now)).toBe('saved')
    expect(cards(doc, 0)[0].box).toBeUndefined()
    expect(cards(doc, 1)[0].box).toBe(1)
    expect(cards(doc, 1)[1]).toMatchObject({ box: 3, due: 9 })
  })
  it('goes by the deck as it is now', () => {
    const doc = note(['a', [{ id: '1', front: 'edited', back: 'y', box: 2, due: now + 3 * DAY }]])
    // studied on another device meanwhile
    expect(answerInNote(doc, 'a', { id: '1', front: 'x', back: 'y' }, 'good', now)).toBe('elsewhere')
    expect(cards(doc, 0)[0].box).toBe(2)
    expect(answerInNote(doc, 'a', { id: '2', front: '', back: '' }, 'good', now)).toBe('gone')
    expect(answerInNote(doc, 'c', { id: '1', front: '', back: '' }, 'good', now)).toBe('gone')
  })
  it('a missed card can be answered again, and isn’t new', () => {
    const doc = note(['a', [{ id: '1', front: 'x', back: 'y', box: 2, due: 5 }]])
    expect(answerInNote(doc, 'a', { id: '1', front: 'x', back: 'y', box: 2, due: 5 }, 'again', now)).toBe('saved')
    expect(isNewCard(cards(doc, 0)[0])).toBe(false)
    expect(answerInNote(doc, 'a', { id: '1', front: 'x', back: 'y', box: 0, due: now }, 'good', now)).toBe('saved')
    expect(cards(doc, 0)[0]).toMatchObject({ front: 'x', box: 1 })
  })
})
