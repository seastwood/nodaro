import * as Y from 'yjs'
import { addQuestions, appendDeck, getContent, isQuizBlock, keepMemory, noteDocName, readCards, saveMarks, writeCards, mergeCards, type Flashcard, type Mark, type QuizQuestion } from '@nodaro/core'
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
    if (c.nodeName === 'flashcards' && c.getAttribute('deckId') === deckId) return isQuizBlock(c) ? null : c
    const inner = findDeck(c, deckId)
    if (inner) return inner
  }
  return null
}

/** The cards a deck has now (null: no such deck), e.g. so the AI is told what it already has. */
export function deckCards(sync: SyncEngine, deck: DeckRef): Flashcard[] | null {
  const doc = sync.getDoc(noteDocName(deck.noteId))
  const el = doc ? findDeck(getContent(doc), deck.deckId) : null
  return el ? readCards(el.getAttribute('cards') as unknown) : null
}

/** Every deck in a note: for "Move to another deck". */
export function decksIn(doc: Y.Doc): { deckId: string; title: string; count: number }[] {
  const out: { deckId: string; title: string; count: number }[] = []
  const walk = (node: Y.XmlFragment | Y.XmlElement) => {
    for (const c of node.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (isQuizBlock(c)) continue
      if (c.nodeName === 'flashcards' && c.getAttribute('deckId')) {
        out.push({ deckId: String(c.getAttribute('deckId')), title: String(c.getAttribute('title') ?? ''), count: readCards(c.getAttribute('cards') as unknown).length })
      } else walk(c)
    }
  }
  walk(getContent(doc))
  return out
}

/**
 * Add cards to a deck, leaving out ones it already has (see mergeCards: `sameFront` for AI-made
 * cards, `keepIds` for cards moved here with their progress), and name it when it has no name.
 * Resolves with how many were added and left out, or null when the deck isn't there any more
 * (deleted, or the note is gone): the app then adds them itself if it is still open.
 */
export async function addToDeck(
  sync: SyncEngine,
  deck: DeckRef,
  more: Partial<Flashcard>[],
  opts: { title?: string; sameFront?: boolean; keepIds?: boolean } = {},
): Promise<{ added: number; skipped: number } | null> {
  const name = noteDocName(deck.noteId)
  const doc = sync.getDoc(name)
  if (!doc || !findDeck(getContent(doc), deck.deckId)) return null
  let out: { added: number; skipped: number } | null = null
  await sync.change(name, (d) => {
    const el = findDeck(getContent(d), deck.deckId)
    if (!el) return
    const r = mergeCards(readCards(el.getAttribute('cards') as unknown), more, opts)
    if (r.added) {
      el.setAttribute('cards', writeCards(r.cards))
      keepMemory(d)
    }
    if (opts.title && !String(el.getAttribute('title') ?? '').trim()) el.setAttribute('title', opts.title.slice(0, 80))
    out = { added: r.added, skipped: r.skipped }
  })
  return out
}

/**
 * Cards made from a book, in the note it's in: a new deck at its end – or, made again, in the deck
 * with that name. Null when the note is gone.
 */
export async function addDeck(sync: SyncEngine, noteId: string, title: string, cards: Partial<Flashcard>[]): Promise<{ added: number; skipped: number } | null> {
  const name = noteDocName(noteId)
  const doc = sync.getDoc(name)
  if (!doc) return null
  const had = decksIn(doc).find((d) => d.title === title)
  if (had) return addToDeck(sync, { noteId, deckId: had.deckId }, cards, { sameFront: true })
  const { cards: all, added, skipped } = mergeCards([], cards, { sameFront: true })
  if (!added) return { added, skipped }
  await sync.change(name, (d) => void appendDeck(d, title, all))
  return { added, skipped }
}

/**
 * Questions your AI made, in their quiz – or in a new one at the end of the note (`deckId` null). Null when
 * the note or the quiz is gone, or the server can't read it: the app then adds them itself if it's still open.
 */
export async function putQuestions(sync: SyncEngine, noteId: string, deckId: string | null, title: string, questions: QuizQuestion[]): Promise<{ added: number; skipped: number } | null> {
  const name = noteDocName(noteId)
  if (!sync.getDoc(name)) return null
  let out: { added: number; skipped: number } | null = null
  await sync.change(name, (d) => void (out = addQuestions(d, deckId, title, questions)))
  return out
}

/** Your AI's marks, on the answers they're for. False when those aren't here (yet): the app puts them there itself. */
export async function putMarks(sync: SyncEngine, deck: DeckRef, tryId: string, marks: Record<string, { mark: Mark; note?: string }>, by: string): Promise<boolean> {
  const name = noteDocName(deck.noteId)
  if (!sync.getDoc(name)) return false
  let ok = false
  await sync.change(name, (d) => void (ok = saveMarks(d, deck.deckId, tryId, marks, by)))
  return ok
}
