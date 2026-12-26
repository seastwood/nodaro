import * as Y from 'yjs'
import { getContent } from './schema'

/**
 * Writing something long: how many words it has, the goal for them, and what goes on its cover.
 * Kept on the folder (or note) in the workspace, like `ordered`.
 */

/** The word count of a note, or of a folder read in order. `off`: hidden again, its goal kept. */
export interface WordCounting {
  goal?: number
  off?: boolean
}

/** A folder read in order as a book: what an EPUB of it says (its name, unless there's a title). */
export interface FolderBook {
  title?: string
  author?: string
  cover?: BookCover | null
}
/** a picture in one of its notes, a drawing in one, or a picture kept on the device it was chosen on */
export type BookCover = { picture: string; note: string } | { drawing: string; note: string } | { own: true }

export const MAX_GOAL = 10_000_000
export const wordGoal = (v: unknown): number | null => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_GOAL, n) : null
}

/** Is the count shown, and with what goal? */
export const countingOf = (x: { words: WordCounting | null } | null | undefined): { goal: number | null } | null => (x?.words && !x.words.off ? { goal: wordGoal(x.words.goal) } : null)

/** scripts written without spaces between words */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const WORD = /[\p{L}\p{N}]/u
let segmenter: Intl.Segmenter | null | undefined
const words = () => (segmenter ??= typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null)

/** Words as a word processor counts them: “well-known” and “don’t” are one each. */
export function countWords(text: string): number {
  let n = 0
  for (const part of text.split(/[\s\u200b\u2013\u2014\u2026]+|--+|\.{3,}/u)) {
    if (!WORD.test(part)) continue
    if (!UNSPACED.test(part)) n++
    else if (words()) for (const s of words()!.segment(part)) n += s.isWordLike ? 1 : 0
    // (an old browser: about two characters a word)
    else n += Math.ceil([...part].length / 2)
  }
  return n
}

/** what isn't the writing itself: code, flash cards, and what's shown by a name (files, trackers…) */
const NOT_COUNTED = new Set(['codeBlock', 'flashcards'])
/** in the middle of a line, and not a break in a word */
const INLINE = new Set(['noteLink', 'dueDate'])

/** The words typed in a note, its title included: no handwriting, transcripts, code or flash cards. */
export function noteWords(doc: Y.Doc): number {
  let text = ''
  const walk = (node: Y.XmlFragment | Y.XmlElement) => {
    for (const c of node.toArray()) {
      if (c instanceof Y.XmlText) {
        for (const op of c.toDelta() as { insert: unknown }[]) if (typeof op.insert === 'string') text += op.insert
      } else if (c instanceof Y.XmlElement && !NOT_COUNTED.has(c.nodeName)) {
        // (a mention in a line, “see [[Ada]]”, is read as words too)
        if (INLINE.has(c.nodeName)) text += c.nodeName === 'noteLink' ? ` ${String(c.getAttribute('label') || c.getAttribute('title') || '')} ` : ' '
        else {
          walk(c)
          text += '\n'
        }
      }
    }
  }
  walk(getContent(doc))
  return countWords(text)
}
