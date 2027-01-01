import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { addCards, answerInNote, cardTimes, getContent, isNewCard, keepMemory, noteDecks, resetCards, restoreNoteContent, writeCards, type Flashcard } from '../src'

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

describe('what is remembered of a card', () => {
  const later = (days: number) => now + days * DAY
  const studied = () => {
    const doc = note(['a', [{ id: '1', front: 'x', back: 'y' }, { id: '2', front: 'p', back: 'q' }]])
    for (const [id, days] of [['1', 0], ['2', 0], ['1', 2], ['1', 13]] as const) expect(answerInNote(doc, 'a', { ...cards(doc, 0).find((c) => c.id === id)! }, 'good', later(days))).toBe('saved')
    return doc
  }
  const deck = (doc: Y.Doc) => getContent(doc).get(0) as Y.XmlElement
  /** what an app from before FSRS does: it reads and saves only the fields it knows */
  const oldApp = (doc: Y.Doc, change: (c: Flashcard) => Flashcard = (c) => c) =>
    deck(doc).setAttribute('cards', JSON.stringify((JSON.parse(deck(doc).getAttribute('cards')!) as Flashcard[]).map(({ mem: _m, ...c }) => change(c))))

  it('is in the deck, and comes back when an older app leaves it out', () => {
    const doc = studied()
    const was = cards(doc, 0)
    expect(was[0].mem!.s).toBeGreaterThan(40)
    oldApp(doc)
    expect(deck(doc).getAttribute('cards')).not.toContain('mem')
    expect(cards(doc, 0)).toEqual(was)
    // and the next answer puts it back in the deck, for every card
    answerInNote(doc, 'a', was[1], 'good', later(13))
    expect(deck(doc).getAttribute('cards')!.match(/"mem"/g)).toHaveLength(2)
  })
  it('counts in an answer given in an older app', () => {
    const doc = studied()
    const was = cards(doc, 0)[0].mem!
    const due = (days: number) => new Date(later(days)).setHours(4, 0, 0, 0)
    oldApp(doc, (c) => (c.id === '1' ? { ...c, box: 5, due: due(50 + 30) } : c))
    const right = noteDecks(doc, later(51))[0].cards[0].mem!
    expect(right.s).toBeGreaterThan(was.s * 1.5)
    oldApp(doc, (c) => (c.id === '1' ? { ...c, box: 0, due: later(50) } : c))
    expect(noteDecks(doc, later(51))[0].cards[0].mem!.s).toBeLessThan(was.s / 2)
    // missed, then right
    oldApp(doc, (c) => (c.id === '1' ? { ...c, box: 1, due: due(51) } : c))
    expect(noteDecks(doc, later(51))[0].cards[0].mem!.s).toBeLessThan(was.s / 2)
  })
  it('goes when the card is started over or deleted, and comes along when an older version is brought back', () => {
    const doc = studied()
    const kept = doc.getMap('cards')
    const before = new Y.Doc()
    Y.applyUpdate(before, Y.encodeStateAsUpdate(doc))
    oldApp(before)
    const was = cards(doc, 0)
    deck(doc).setAttribute('cards', writeCards([resetCards(was)[0]]))
    keepMemory(doc)
    expect([...kept.keys()]).toEqual([])
    restoreNoteContent(doc, before)
    expect(cards(doc, 0)).toEqual(was)
    expect(kept.size).toBe(2)
  })
})

describe('adding cards you wrote', () => {
  const src = { noteId: 'note00000001', find: 'The tide went out' }
  it('makes a deck at the end, before the empty last line, and then adds to it', () => {
    const doc = new Y.Doc()
    getContent(doc).push([new Y.XmlElement('heading'), new Y.XmlElement('paragraph')])
    const first = addCards(doc, null, 'Tides', [{ front: 'What went out?', back: 'The tide', src }])!
    expect(first.added).toBe(1)
    expect(getContent(doc).toArray().map((e) => (e as Y.XmlElement).nodeName)).toEqual(['heading', 'flashcards', 'paragraph'])
    expect(addCards(doc, first.deckId, '', [{ front: 'What went out?', back: 'The tide' }, { front: 'a', back: 'b' }])).toMatchObject({ added: 1, skipped: 1 })
    expect(noteDecks(doc)).toEqual([expect.objectContaining({ title: 'Tides', cards: [expect.objectContaining({ src }), expect.objectContaining({ front: 'a' })] })])
    expect(addCards(doc, 'gone', '', [{ front: 'a', back: 'b' }])).toBeNull()
    // nothing on it: no empty deck is left behind
    addCards(doc, null, 'Empty', [{ front: ' ', back: '' }])
    expect(noteDecks(doc)).toHaveLength(1)
  })
  it('an answer keeps where a card is from', () => {
    const doc = new Y.Doc()
    const { deckId } = addCards(doc, null, 'Tides', [{ front: 'x', back: 'y', src }])!
    answerInNote(doc, deckId, noteDecks(doc)[0].cards[0], 'good', now)
    expect(noteDecks(doc)[0].cards[0]).toMatchObject({ box: 1, src })
  })
})
