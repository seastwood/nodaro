import * as Y from 'yjs'
import { answer, isDue, mergeCards, readCards, writeCards, type Flashcard, type Grade } from './flashcards'
import { newId } from './ids'
import { isQuizBlock } from './quiz'
import { getContent } from './schema'

/**
 * Flash card decks across notes: finding them in a note, and saving one answer in the deck it
 * belongs to (web: lib/studyCount.ts, lib/studyCards.ts, components/StudyAll.tsx).
 */
export interface NoteDeck {
  deckId: string
  title: string
  cards: Flashcard[]
  /** it holds the words you saved (words.ts) */
  words?: boolean
}

/** The deck blocks in a note, wherever they sit (a list, a column…). Quizzes are kept in the same kind of block: not those. */
export function deckElements(doc: Y.Doc): Y.XmlElement[] {
  const out: Y.XmlElement[] = []
  const walk = (node: Y.XmlFragment | Y.XmlElement) => {
    for (const c of node.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'flashcards') isQuizBlock(c) || out.push(c)
      else walk(c)
    }
  }
  walk(getContent(doc))
  return out
}

export const cardsOf = (el: Y.XmlElement) => readCards(el.getAttribute('cards') as unknown)
export const deckIdOf = (el: Y.XmlElement) => String(el.getAttribute('deckId') ?? '')
const titleOf = (el: Y.XmlElement) => String(el.getAttribute('title') ?? '')

/** What a deck of saved words is called. An app from before them can lose the block's `words` attribute, so the name counts too. */
export const WORDS_TITLE = 'Words'
export const hasWords = (el: Y.XmlElement) => Boolean(el.getAttribute('words')) || titleOf(el) === WORDS_TITLE

export const noteDecks = (doc: Y.Doc): NoteDeck[] => deckElements(doc).map((el) => ({ deckId: deckIdOf(el), title: titleOf(el), cards: cardsOf(el), ...(hasWords(el) ? { words: true } : {}) }))

/** When each card in a note is due (0: new) – enough to count them without opening the note. */
export const cardTimes = (doc: Y.Doc): number[] => deckElements(doc).flatMap((el) => cardsOf(el).map((c) => c.due ?? 0))

/** Never studied (a missed card has a time it's due). */
export const isNewCard = (c: Flashcard) => !c.box && !c.due

/**
 * Save one answer, changing only that card, as the deck is now. `gone`: the card or its deck isn't
 * there any more. `elsewhere`: it was studied on another device since it was shown, and isn't due:
 * that answer stays.
 */
export function answerInNote(doc: Y.Doc, deckId: string, shown: Flashcard, grade: Grade, now = Date.now()): 'saved' | 'gone' | 'elsewhere' {
  for (const el of deckElements(doc)) {
    if (deckIdOf(el) !== deckId) continue
    const cards = cardsOf(el)
    const card = cards.find((c) => c.id === shown.id)
    if (!card) continue
    if (((card.box ?? 0) !== (shown.box ?? 0) || card.due !== shown.due) && !isDue(card, now)) return 'elsewhere'
    doc.transact(() => el.setAttribute('cards', writeCards(cards.map((c) => (c === card ? answer(card, grade, now) : c)))))
    return 'saved'
  }
  return 'gone'
}

/** A new deck at the end of a note, before an empty last line, which stays there to write on. Returns its id. */
export function appendDeck(doc: Y.Doc, title: string, cards: Flashcard[], words = false): string {
  const root = getContent(doc)
  const deck = new Y.XmlElement('flashcards')
  const deckId = newId()
  deck.setAttribute('deckId', deckId)
  deck.setAttribute('title', title)
  deck.setAttribute('cards', writeCards(cards))
  if (words) deck.setAttribute('words', '1')
  const last = root.length ? root.get(root.length - 1) : null
  const blank = last instanceof Y.XmlElement && last.nodeName === 'paragraph' && !last.toArray().some((c) => !(c instanceof Y.XmlText) || c.length)
  if (blank) root.insert(root.length - 1, [deck])
  else root.insert(root.length, [deck, new Y.XmlElement('paragraph')])
  return deckId
}

/**
 * Add cards you wrote to a deck in this note, or to a new one at its end (`deckId` null). Ones the deck has
 * already are left out. Null when that deck isn't there any more.
 */
export function addCards(doc: Y.Doc, deckId: string | null, title: string, more: Partial<Flashcard>[]): { deckId: string; added: number; skipped: number } | null {
  if (deckId === null) {
    const r = mergeCards([], more)
    if (!r.added) return { deckId: '', added: 0, skipped: r.skipped }
    let id = ''
    doc.transact(() => (id = appendDeck(doc, title, r.cards)))
    return { deckId: id, added: r.added, skipped: r.skipped }
  }
  const el = deckElements(doc).find((e) => deckIdOf(e) === deckId)
  if (!el) return null
  const r = mergeCards(cardsOf(el), more)
  if (r.added) doc.transact(() => el.setAttribute('cards', writeCards(r.cards)))
  return { deckId, added: r.added, skipped: r.skipped }
}
