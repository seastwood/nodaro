/**
 * Code blocks that show as what their text describes: a formula (`math`, written in LaTeX) or a
 * diagram (`mermaid`). They're ordinary code blocks with that language, so an app that doesn't know
 * this shows their text. The drawing itself is in draw.ts, loaded only when there's something to draw.
 */
export type DrawnKind = 'math' | 'mermaid'

/** What a code block marked with this language is drawn as; null: it's code. */
export function drawnAs(language: unknown): DrawnKind | null {
  // (imported Markdown can have more after the language: "mermaid theme=…")
  const l = typeof language === 'string' ? language.trim().split(/[\s{,]/)[0].toLowerCase() : ''
  return l === 'math' || l === 'mermaid' ? l : null
}
