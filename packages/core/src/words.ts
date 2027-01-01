import * as Y from 'yjs'
import { WORDS_TITLE, appendDeck, cardsOf, deckElements, hasWords, deckIdOf } from './decks'
import { MAX_CARDS, mergeCards, writeCards, type CardSource, type Flashcard } from './flashcards'

/**
 * Words to remember
 * -----------------
 *
 * A word you save while reading is a flash card in the note's deck of words: the word on the front; on the back
 * what it means, and under that, in quotes, the sentence it was in. So words are studied, synced and given
 * away like any other card. (Imported as '@nodaro/core/words', to keep it out of the start.)
 */
export const wordBack = (meaning: string, sentence: string) => [meaning.trim(), sentence.trim() && `“${sentence.replace(/\s+/g, ' ').trim()}”`].filter(Boolean).join('\n\n')

/** A word's meaning ('' while it has none) and its sentence, from the back of its card. */
export function readWordBack(back: string): { meaning: string; sentence: string } {
  const at = back.lastIndexOf('\n\n')
  const last = back.slice(at < 0 ? 0 : at + 2).trim()
  if (!/^“[^]*”$/.test(last)) return { meaning: back.trim(), sentence: '' }
  return { meaning: at < 0 ? '' : back.slice(0, at).trim(), sentence: last.slice(1, -1) }
}

/** Save a word in the note's deck of words (made when there's none, or they're full). `added` false: it's there already. */
export function addWord(doc: Y.Doc, word: string, sentence: string, src?: CardSource): { deckId: string; card: Flashcard; added: boolean } {
  const card: Partial<Flashcard> = { front: word, back: wordBack('', sentence), ...(src ? { src } : {}) }
  const decks = deckElements(doc).filter((el) => hasWords(el) && deckIdOf(el))
  for (const el of decks) {
    const had = cardsOf(el)
    if (!mergeCards(had, [card], { sameFront: true }).skipped) continue
    const same = had.find((c) => mergeCards([c], [card], { sameFront: true }).skipped)!
    return { deckId: deckIdOf(el), card: same, added: false }
  }
  const el = decks.find((d) => cardsOf(d).length < MAX_CARDS)
  const { cards } = mergeCards(el ? cardsOf(el) : [], [card], { sameFront: true })
  let deckId = el ? deckIdOf(el) : ''
  doc.transact(() => {
    if (el) el.setAttribute('cards', writeCards(cards))
    else deckId = appendDeck(doc, WORDS_TITLE, cards, true)
  })
  return { deckId, card: cards[cards.length - 1], added: true }
}

/** Change one card as it is now, or take it out (`change` gives null). False when it isn't there any more. */
export function changeCard(doc: Y.Doc, deckId: string, cardId: string, change: (c: Flashcard) => Flashcard | null): boolean {
  for (const el of deckElements(doc)) {
    if (deckIdOf(el) !== deckId) continue
    const cards = cardsOf(el)
    const card = cards.find((c) => c.id === cardId)
    if (!card) continue
    const next = change(card)
    if (next !== card) doc.transact(() => el.setAttribute('cards', writeCards(cards.flatMap((c) => (c !== card ? [c] : next ? [next] : [])))))
    return true
  }
  return false
}
