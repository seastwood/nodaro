import * as Y from 'yjs'

/**
 * Coloured boxes (Note, Tip, Important, Warning)
 * ==============================================
 *
 * A box is an ordinary quote whose first line says what it is: "[!WARNING]", with a title of its own
 * after it if you like – as GitHub and Obsidian write it. The kind is not an attribute of the quote:
 * an app that doesn't know the attribute drops it at the first edit anywhere in the note (tried),
 * while it keeps (and shows) a line of text.
 */
export type BoxKind = 'note' | 'tip' | 'important' | 'warning'

export const BOXES: { kind: BoxKind; label: string }[] = [
  { kind: 'note', label: 'Note' },
  { kind: 'tip', label: 'Tip' },
  { kind: 'important', label: 'Important' },
  { kind: 'warning', label: 'Warning' },
]

/** The other words GitHub, Obsidian and manuals use: each looks like one of the four, and keeps its name. */
const WORDS = new Map<string, BoxKind>([
  ...BOXES.map((b): [string, BoxKind] => [b.kind, b.kind]),
  ...['info', 'abstract', 'summary', 'tldr', 'todo', 'example', 'question', 'help', 'faq'].map((w): [string, BoxKind] => [w, 'note']),
  ...['hint', 'success', 'check', 'done'].map((w): [string, BoxKind] => [w, 'tip']),
  ...['caution', 'attention', 'danger', 'error', 'failure', 'fail', 'missing', 'bug'].map((w): [string, BoxKind] => [w, 'warning']),
])

export interface BoxMark {
  kind: BoxKind
  /** what it's called: "Warning", "Danger" */
  label: string
  /** how many characters at the start of the line say so (the rest is its title) */
  length: number
}

/** Does this line start a box? (a word that isn't known, like [!NOTES], leaves it a quote) */
export function boxMark(line: string): BoxMark | null {
  const m = /^\[!([a-z]+)\][+-]?[ \t]*/i.exec(line)
  const word = m?.[1].toLowerCase()
  const kind = word && WORDS.get(word)
  return kind ? { kind, label: word[0].toUpperCase() + word.slice(1), length: m![0].length } : null
}

/** The box a quote in a note is, or null: an ordinary quote. */
export function boxOf(quote: Y.XmlElement): BoxMark | null {
  if (quote.nodeName !== 'blockquote') return null
  const line = quote.firstChild
  if (!(line instanceof Y.XmlElement) || line.nodeName !== 'paragraph' || !(line.firstChild instanceof Y.XmlText)) return null
  const run = (line.firstChild.toDelta() as { insert?: unknown; attributes?: object }[])[0]
  return typeof run?.insert === 'string' && !Object.keys(run.attributes ?? {}).length ? boxMark(run.insert) : null
}

/** For a quote's words, without formatting: how much of its first line is the mark, and the name to read there ("Warning: "). */
export function boxWords(quote: Y.XmlElement): { length: number; name: string } | null {
  const box = boxOf(quote)
  if (!box) return null
  const line = quote.firstChild as Y.XmlElement
  const runs = (line.firstChild as Y.XmlText).toDelta() as { insert?: unknown }[]
  const next = line.length > 1 ? (line.get(1) as Y.XmlElement) : null
  const titled = String(runs[0].insert).length > box.length || runs.length > 1 || (next !== null && next.nodeName !== 'hardBreak')
  return { length: box.length, name: titled ? `${box.label}: ` : box.label }
}
