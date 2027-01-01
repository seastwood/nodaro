import type * as Y from 'yjs'
import { noteDecks, textMarks, type CardSource, type Flashcard, type NoteData } from '@nodaro/core'
import { readWordBack } from '@nodaro/core/words'
import { MARK_COLORS, highlightsOf, type MarkColor } from './books'
import { firstWords } from './findText'
import { marksOf } from './search'
import { eachNote } from './studyCards'

/** What you marked while reading, out of every note: highlights in its text and its books, and saved words. */
export interface Mark {
  id: string
  noteId: string
  text: string
  /** one of the highlighter's colours; null: another one, pasted in */
  color: MarkColor | null
  /** what you wrote about it */
  note: string
  /** the chapter */
  label: string
  /** when, for one in a book */
  at: number
  src: CardSource
}
export interface SavedWord {
  id: string
  noteId: string
  deckId: string
  card: Flashcard
  meaning: string
  sentence: string
}
export interface NoteMarks {
  marks: Mark[]
  words: SavedWord[]
}

const colorOf = (c: string): MarkColor | null => MARK_COLORS.find((k) => c === k || c === `var(--hl-${k})`) ?? null

/** One note's. Those in its text come first, in their order, then those in its books, through the book. */
export function marksIn(doc: Y.Doc, noteId: string): NoteMarks {
  const inText = textMarks(doc).map((m, i): Mark => ({ id: `${noteId}/${i}`, noteId, text: m.text, color: m.color ? colorOf(m.color) : 'yellow', note: '', label: '', at: 0, src: { noteId, find: firstWords(m.run || m.text) } }))
  const inBooks = [...highlightsOf(doc).entries()]
    .sort(([, a], [, b]) => a.book.localeCompare(b.book) || a.fraction - b.fraction || a.at - b.at)
    .map(([id, h]): Mark => ({ id: `${noteId}/${id}`, noteId, text: h.text, color: colorOf(h.color), note: h.note ?? '', label: h.label ?? '', at: h.at ?? 0, src: { noteId, book: h.book, cfi: h.cfi, ...(h.label ? { label: h.label } : {}) } }))
  const words = noteDecks(doc)
    .filter((d) => d.words)
    .flatMap((d) => d.cards.map((card): SavedWord => ({ id: `${noteId}/${d.deckId}/${card.id}`, noteId, deckId: d.deckId, card, ...readWordBack(card.back) })))
  return { marks: [...inText, ...inBooks], words }
}

const none = (id: string) => marksOf(id)?.every((n) => !n)

/** Those of these notes, by note. Notes known to have none aren't opened. `failed`: how many couldn't be read. */
export const readMarks = (notes: NoteData[], onStep: (done: number, of: number) => void, stopped: () => boolean) => eachNote(notes.filter((n) => !none(n.id)), marksIn, onStep, stopped)

/** One note's again (also when it isn't counted yet); null when it can't be read. */
export const readAgain = async (note: NoteData): Promise<NoteMarks | null> => (await eachNote([note], marksIn, () => undefined, () => false)).found.get(note.id) ?? null
