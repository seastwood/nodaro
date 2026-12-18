import * as Y from 'yjs'
import { getContent, noteDocName, readCards, writeCards, newId, MAX_CARDS } from '@nodaro/core'
import type { SyncEngine } from './sync'

/**
 * Putting AI-made flash cards into their deck, on the server
 * (http.ts POST /api/ai/flashcards; web: editor/flashcards.tsx)
 * ==========================================================
 *
 * A slow model takes minutes. The app used to add the cards itself when the job finished,
 * but only if the deck stayed open on screen that long: leave the note (or check Jobs, or
 * let the phone sleep) and the job finished "done" with the cards going nowhere. Now the
 * server adds them to the deck block in the note, like any other change, so they sync to
 * every device whether or not the deck is open.
 */

export interface DeckRef {
  noteId: string
  deckId: string
}

/** The deck block with this id, anywhere in the note (it may sit in a list, a column…). */
function findDeck(node: Y.XmlFragment | Y.XmlElement, deckId: string): Y.XmlElement | null {
  for (const c of node.toArray()) {
    if (!(c instanceof Y.XmlElement)) continue
    if (c.nodeName === 'flashcards' && c.getAttribute('deckId') === deckId) return c
    const inner = findDeck(c, deckId)
    if (inner) return inner
  }
  return null
}

/**
 * Add cards to a deck (the same front and back twice: once) and name it when it has no name.
 * Resolves with how many were added, or null when the deck isn't there any more (deleted, or the
 * note is gone): the app then adds them itself if it is still open.
 */
export async function addToDeck(sync: SyncEngine, deck: DeckRef, more: { front: string; back: string }[], title?: string): Promise<number | null> {
  const name = noteDocName(deck.noteId)
  const doc = sync.getDoc(name)
  if (!doc || !findDeck(getContent(doc), deck.deckId)) return null
  let added: number | null = null
  await sync.change(name, (d) => {
    const el = findDeck(getContent(d), deck.deckId)
    if (!el) return
    const cards = readCards(el.getAttribute('cards') as unknown)
    const have = new Set(cards.map((c) => `${c.front}\u0000${c.back}`))
    const fresh = more
      .map((c) => ({ id: newId(), front: String(c.front ?? ''), back: String(c.back ?? '') }))
      .filter((c) => (c.front || c.back) && !have.has(`${c.front}\u0000${c.back}`) && Boolean(have.add(`${c.front}\u0000${c.back}`)))
      .slice(0, Math.max(0, MAX_CARDS - cards.length))
    if (fresh.length) el.setAttribute('cards', writeCards([...cards, ...fresh]))
    if (title && !String(el.getAttribute('title') ?? '').trim()) el.setAttribute('title', title.slice(0, 80))
    added = fresh.length
  })
  return added
}
