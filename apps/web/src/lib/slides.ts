import type { JSONContent } from '@tiptap/core'

/**
 * A note cut into slides (components/Present.tsx). Dividers say where a slide ends; a note without any starts
 * one at each heading. A heading right under another stays with it. `rest`: the note without its title,
 * which has a slide of its own, along with what comes before the first cut if that's no more than a line or two.
 */
export function cutSlides(rest: JSONContent[]): { intro: JSONContent[]; slides: JSONContent[][] } {
  const byLine = rest.some((n) => n.type === 'horizontalRule')
  const parts: JSONContent[][] = [[]]
  for (const n of rest) {
    const now = parts.at(-1)!
    if (byLine ? n.type === 'horizontalRule' : n.type === 'heading' && now.some((x) => x.type !== 'heading')) parts.push([])
    if (n.type !== 'horizontalRule') parts.at(-1)!.push(n)
  }
  const full = parts.map((p) => trim(p)).filter((p) => p.length)
  const first = trim(parts[0])
  const short = first.length > 0 && first.length <= 2 && first.every((n) => n.type === 'paragraph') && first.reduce((n, p) => n + wordsIn(p).length, 0) <= 200
  return short && full.length > 1 ? { intro: first, slides: full.slice(1) } : { intro: [], slides: full }
}

const wordsIn = (n: JSONContent): string => (n.text ?? '') + (n.content ?? []).map(wordsIn).join(' ')
const blank = (n: JSONContent) => n.type === 'paragraph' && !n.content?.length

/** Without the empty lines before and after. */
function trim(nodes: JSONContent[]): JSONContent[] {
  const a = nodes.findIndex((n) => !blank(n))
  if (a < 0) return []
  let b = nodes.length
  while (blank(nodes[b - 1])) b--
  return nodes.slice(a, b)
}
