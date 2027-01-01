import type { CardSource } from '@nodaro/core'
import { isEncryptedNote } from './bookText'
import { Store } from './store'

/**
 * Making flash cards from what you're reading
 * ===========================================
 *
 * Selected text in a note or a book, or the text of a file (a PDF), goes to one window
 * (components/MakeCards.tsx), which the note it's in shows. Each card keeps where it's from (`src`).
 */
export interface CardMaking {
  /** the note the cards go in: the one with the text, the book or the file */
  noteId: string
  text: string
  src: CardSource
  /** a new deck's name */
  title: string
  /** a whole file's text: the part to use is chosen first */
  choose?: boolean
}
export const cardMaker = new Store<{ making: CardMaking | null }>({ making: null })
export const makeCards = (making: CardMaking) => cardMaker.set({ making })
export const closeCardMaker = () => cardMaker.set({ making: null })

/** notes whose editor is there to show the window, and how many of them */
const editors = new Map<string, number>()
/** A note's editor is there; returns what to call as it goes. The window goes with it, unless another takes over (a note's editor can be made twice as it opens). */
export function showsCardMaker(noteId: string): () => void {
  editors.set(noteId, (editors.get(noteId) ?? 0) + 1)
  return () => {
    const left = (editors.get(noteId) ?? 1) - 1
    if (left) editors.set(noteId, left)
    else editors.delete(noteId)
    const { making } = cardMaker.get()
    if (making?.noteId === noteId) setTimeout(() => !editors.has(noteId) && cardMaker.get().making === making && closeCardMaker(), 1000)
  }
}

/** Cards, or a quiz's questions, going to another note (null: one your server can read): out of an encrypted note, they don't take its words or names along. */
export const cardsLeaving = <T extends { src?: CardSource }>(cards: T[], to: string | null): T[] =>
  cards.map((c) => {
    if (!c.src || !isEncryptedNote(c.src.noteId) || (to && isEncryptedNote(to))) return c
    const { src: _src, ...rest } = c
    return rest as T
  })
