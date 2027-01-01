import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { classHighlighter, highlightTree } from '@lezer/highlight'

/**
 * Colours for code: which parts of a text are keywords, strings, comments… in its language. Loaded
 * only when a note has a code block with a language (lib/codeDraw.ts); the Workspace's editor uses
 * the same languages.
 */
export interface Colored {
  from: number
  to: number
  /** "tok-keyword", "tok-string"… (styles/code-blocks.css) */
  cls: string
}
export type Painter = (text: string) => Colored[]

/** longer code stays plain: it's read again at every letter typed */
const MAX = 50_000

/** What colours code in this language; null when it isn't known. */
export async function painterFor(language: string): Promise<Painter | null> {
  const found = LanguageDescription.matchLanguageName(languages, language, false)
  if (!found) return null
  const { parser } = (await found.load()).language
  return (text) => {
    const out: Colored[] = []
    if (text.length <= MAX) highlightTree(parser.parse(text), classHighlighter, (from, to, cls) => void out.push({ from, to, cls }))
    return out
  }
}
