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
export type BoxKind = 'note' | 'tip' | 'important' | 'warning' | 'notes' | 'slide'

/**
 * Two kinds are only for the one presenting: "[!NOTES]", what to say with the slide it's on, and
 * "[!SLIDE] two columns", how that slide is laid out. Neither is shown on slides, shared pages, paper
 * or in books. (A slide mark says it all in its line: blocks after that line are ordinary ones.)
 */
export const isSpeakerBox = (kind: BoxKind) => kind === 'notes' || kind === 'slide'

/** How a slide can be laid out. `label`, in small letters, is what's written after "[!SLIDE]". */
export const SLIDE_LAYOUTS = [
  { layout: 'auto', label: 'Automatic' },
  { layout: 'plain', label: 'Top to bottom' },
  { layout: 'beside', label: 'Picture beside text' },
  { layout: 'columns', label: 'Two columns' },
  { layout: 'picture', label: 'Big picture' },
  { layout: 'words', label: 'Big words' },
] as const
export type SlideLayout = (typeof SLIDE_LAYOUTS)[number]['layout']

/** The first line of a box of this kind. */
export const boxLine = (kind: BoxKind, layout: SlideLayout = 'auto') =>
  `[!${kind.toUpperCase()}]${kind === 'slide' ? ` ${SLIDE_LAYOUTS.find((l) => l.layout === layout)!.label.toLowerCase()}` : ''}`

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
  /** a slide mark: the layout it asks for (its whole line is the mark) */
  layout?: SlideLayout
}

/** Does this line start a box? (a word that isn't known, like [!QUOTE], leaves it a quote) */
export function boxMark(line: string): BoxMark | null {
  const m = /^\[!([a-z]+)\][+-]?[ \t]*/i.exec(line)
  const word = m?.[1].toLowerCase()
  if (word === 'notes') return { kind: 'notes', label: 'Speaker notes', length: m![0].length }
  if (word === 'slide') {
    const asked = line.slice(m![0].length).trim().toLowerCase().replace(/\s+/g, ' ')
    const { layout, label } = SLIDE_LAYOUTS.find((l) => l.label.toLowerCase() === asked) ?? SLIDE_LAYOUTS[0]
    return { kind: 'slide', label: `Slide layout: ${label}`, length: line.length, layout }
  }
  const kind = word && WORDS.get(word)
  return kind ? { kind, label: word[0].toUpperCase() + word.slice(1), length: m![0].length } : null
}

/**
 * The box a quote is, from the start of its first line: `first`, its first piece of text, and whether that has
 * any formatting, and `words`, its text up to anything else. Formatting makes a coloured box an ordinary quote
 * again, but what's for the speaker stays so: making it bold mustn't show it to everyone.
 */
export function boxFrom(first: string, formatted: boolean, words: string): BoxMark | null {
  const box = boxMark(words)
  if (box && isSpeakerBox(box.kind)) return box
  return formatted ? null : boxMark(first)
}

/** The box a quote in a note is, or null: an ordinary quote. */
export function boxOf(quote: Y.XmlElement): BoxMark | null {
  if (quote.nodeName !== 'blockquote') return null
  const line = quote.firstChild
  if (!(line instanceof Y.XmlElement) || line.nodeName !== 'paragraph' || !(line.firstChild instanceof Y.XmlText)) return null
  const runs = line.firstChild.toDelta() as { insert?: unknown; attributes?: object }[]
  const [run] = runs
  return typeof run?.insert === 'string' ? boxFrom(run.insert, Object.keys(run.attributes ?? {}).length > 0, runs.map((r) => (typeof r.insert === 'string' ? r.insert : '')).join('')) : null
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
