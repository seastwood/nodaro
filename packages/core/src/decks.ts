import * as Y from 'yjs'
import { answer, isDue, readCards, writeCards, type Flashcard, type Grade } from './flashcards'
import { getContent } from './schema'

/**
 * Flash card decks across notes: finding them in a note, and saving one answer in the deck it
 * belongs to (web: lib/studyCount.ts, lib/studyCards.ts, components/StudyAll.tsx).
 */
export interface NoteDeck {
  deckId: string
  title: string
  cards: Flashcard[]
}

/** The deck blocks in a note, wherever they sit (a list, a column…). */
function deckElements(doc: Y.Doc): Y.XmlElement[] {
  const out: Y.XmlElement[] = []
  const walk = (node: Y.XmlFragment | Y.XmlElement) => {
    for (const c of node.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'flashcards') out.push(c)
      else walk(c)
    }
  }
  walk(getContent(doc))
  return out
}

const cardsOf = (el: Y.XmlElement) => readCards(el.getAttribute('cards') as unknown)
const idOf = (el: Y.XmlElement) => String(el.getAttribute('deckId') ?? '')

export const noteDecks = (doc: Y.Doc): NoteDeck[] => deckElements(doc).map((el) => ({ deckId: idOf(el), title: String(el.getAttribute('title') ?? ''), cards: cardsOf(el) }))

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
    if (idOf(el) !== deckId) continue
    const cards = cardsOf(el)
    const card = cards.find((c) => c.id === shown.id)
    if (!card) continue
    if (((card.box ?? 0) !== (shown.box ?? 0) || card.due !== shown.due) && !isDue(card, now)) return 'elsewhere'
    doc.transact(() => el.setAttribute('cards', writeCards(cards.map((c) => (c === card ? answer(card, grade, now) : c)))))
    return 'saved'
  }
  return 'gone'
}
