/** Words and sentences in plain text, for saving a word (lib/words.ts). */

const MAX_SENTENCE = 400

/** The word without the punctuation round it. */
export const bareWord = (s: string) => s.replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}]+$/gu, '')

/** The word at a place in a text; null between words. */
export function wordAt(text: string, at: number): { from: number; to: number } | null {
  for (const m of text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu)) if (m.index <= at && at <= m.index + m[0].length) return { from: m.index, to: m.index + m[0].length }
  return null
}

/** The sentence a piece of a text is in (several, when it runs over them), cut off around it when it's very long. */
export function sentenceAround(text: string, from: number, to: number): string {
  let start = 0
  let end = text.length
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    for (const s of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text)) {
      if (s.index <= from) start = s.index
      if (s.index + s.segment.length >= to) {
        end = s.index + s.segment.length
        break
      }
    }
  }
  if (end - start <= MAX_SENTENCE) return text.slice(start, end).replace(/\s+/g, ' ').trim()
  const room = Math.max(0, (MAX_SENTENCE - (to - from)) / 2)
  const a = Math.max(start, Math.floor(from - room))
  const b = Math.min(end, Math.ceil(to + room))
  const part = text.slice(a, b).replace(/\s+/g, ' ')
  return `${a > start ? `…${part.replace(/^\S*\s/, '')}` : part.trimStart()}`.replace(b < end ? /\s\S*$/ : /\s*$/, b < end ? '…' : '')
}
