import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { getContent, noteDocName, readCards, writeCards } from '@nodaro/core'
import { addToDeck } from '../src/flashcardsWrite'
import type { SyncEngine } from '../src/sync'

/** A note with a deck nested in a list item, and a sync engine that changes it in place. */
function setup(cards = '[]', title = '') {
  const doc = new Y.Doc()
  const deck = new Y.XmlElement('flashcards')
  deck.setAttribute('deckId', 'deck1234')
  deck.setAttribute('title', title)
  deck.setAttribute('cards', cards)
  const li = new Y.XmlElement('listItem')
  li.insert(0, [deck])
  const ul = new Y.XmlElement('bulletList')
  ul.insert(0, [li])
  getContent(doc).insert(0, [new Y.XmlElement('paragraph'), ul])
  const sync = {
    getDoc: (name: string) => (name === noteDocName('abcdefgh12') ? doc : null),
    change: async (_: string, fn: (d: Y.Doc) => void) => doc.transact(() => fn(doc)),
  } as unknown as SyncEngine
  return { doc, deck, sync }
}

describe('addToDeck', () => {
  it('adds new cards to the deck in the note, once each, and names it', async () => {
    const { deck, sync } = setup(writeCards([{ id: 'a', front: 'Q1', back: 'A1', box: 2 }]))
    const n = await addToDeck(sync, { noteId: 'abcdefgh12', deckId: 'deck1234' }, [
      { front: 'Q1', back: 'A1' },
      { front: 'Q2', back: 'A2' },
      { front: 'Q2', back: 'A2' },
    ], 'Biology')
    expect(n).toBe(1)
    const cards = readCards(deck.getAttribute('cards'))
    expect(cards.map((c) => c.front)).toEqual(['Q1', 'Q2'])
    expect(cards[0].box).toBe(2)
    expect(deck.getAttribute('title')).toBe('Biology')
  })

  it('keeps a name the deck already has', async () => {
    const { deck, sync } = setup('[]', 'Mine')
    await addToDeck(sync, { noteId: 'abcdefgh12', deckId: 'deck1234' }, [{ front: 'Q', back: 'A' }], 'Other')
    expect(deck.getAttribute('title')).toBe('Mine')
  })

  it('returns null when the deck or note is gone', async () => {
    const { sync } = setup()
    expect(await addToDeck(sync, { noteId: 'abcdefgh12', deckId: 'nope0000' }, [{ front: 'Q', back: 'A' }])).toBeNull()
    expect(await addToDeck(sync, { noteId: 'zzzzzzzz12', deckId: 'deck1234' }, [{ front: 'Q', back: 'A' }])).toBeNull()
  })
})
