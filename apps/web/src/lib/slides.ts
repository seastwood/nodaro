import type { JSONContent } from '@tiptap/core'
import { boxFrom, isSpeakerBox, type BoxMark, type SlideLayout } from '@nodaro/core'

/**
 * A note cut into slides (components/Present.tsx). Dividers say where a slide ends; a note without any starts
 * one at each heading. A heading right under another stays with it. `rest`: the note without its title,
 * which has a slide of its own, along with what comes before the first cut if that's no more than a line or two.
 *
 * Two marked quotes (core's boxes.ts) belong to the slide they're on and aren't shown on it: speaker notes
 * ("[!NOTES]") and its layout ("[!SLIDE] two columns").
 */
export interface CutSlide {
  nodes: JSONContent[]
  /** what to say with it, for the one presenting only */
  notes: JSONContent[]
  layout: SlideLayout
}

export function cutSlides(rest: JSONContent[]): { intro: CutSlide; slides: CutSlide[] } {
  // Imported decks start with the first slide's heading as the note title.
  // Keep its whole body with it, leaving the attached original in the editor.
  const file = rest[0]
  const deck = file?.type === 'file' && file.attrs?.original && /\.(pptx?|ppsx?|key|sxi|fodp)$/i.test(file.attrs.name)
  if (deck) rest = rest.slice(1)
  const parts = slideParts(rest).map(([from, to]) => pull(rest.slice(from, to)))
  const first = parts[0]
  const short = first.nodes.length > 0 && first.nodes.length <= 2 && first.nodes.every((n) => n.type === 'paragraph') && first.nodes.reduce((n, p) => n + wordsIn(p).length, 0) <= 200
  const none: CutSlide = { nodes: [], notes: [], layout: 'auto' }
  const intro = deck || !first.nodes.length || (short && parts.slice(1).some((p) => p.nodes.length)) ? first : none
  const slides: CutSlide[] = []
  for (const p of parts) {
    if (p === intro) continue
    if (p.nodes.length) slides.push(p)
    // (notes with nothing else between two dividers: to the slide before)
    else (slides.at(-1) ?? intro).notes.push(...p.notes)
  }
  return { intro, slides }
}

/** Where each slide is among these blocks: from (with any divider left out), up to. The first may be empty. */
export function slideParts(rest: JSONContent[]): [number, number][] {
  const byLine = rest.some(isDivider)
  const parts: [number, number][] = []
  let from = 0
  rest.forEach((n, i) => {
    if (byLine ? !isDivider(n) : n.type !== 'heading' || !rest.slice(from, i).some((x) => x.type !== 'heading' && boxIn(x)?.kind !== 'slide')) return
    // (a layout written just over the heading is for the slide that heading starts, unless it's right under this one's)
    let cut = i
    if (!byLine) for (let b = i - 1; b >= from && (blank(rest[b]) || boxIn(rest[b])?.kind === 'slide'); b--) if (!blank(rest[b]) && !(b > from && rest.slice(from, b).every((x) => x.type === 'heading'))) cut = b
    parts.push([from, cut])
    from = byLine ? i + 1 : cut
  })
  return [...parts, [from, rest.length]]
}

/** The coloured box, speaker notes or slide mark this block is. */
export function boxIn(n: JSONContent): BoxMark | null {
  const line = n.type === 'blockquote' ? n.content?.[0] : undefined
  const inside = (line?.type === 'paragraph' && line.content) || []
  const end = inside.findIndex((x) => x.type !== 'text')
  const words = (end < 0 ? inside : inside.slice(0, end)).map((x) => x.text ?? '')
  return words.length ? boxFrom(words[0], Boolean(inside[0].marks?.length), words.join('')) : null
}

/** Takes the speaker notes and the layout out of a slide's blocks, also from inside a list or table. */
function pull(blocks: JSONContent[]): CutSlide {
  const notes: JSONContent[] = []
  let layout: SlideLayout = 'auto'
  const clean = (nodes: JSONContent[]): JSONContent[] =>
    nodes.flatMap((n) => {
      const box = boxIn(n)
      if (!box || !isSpeakerBox(box.kind)) return [n.content ? { ...n, content: clean(n.content) } : n]
      const [line, ...rest] = n.content!
      if (box.kind === 'slide') {
        layout = box.layout ?? 'auto'
        return clean(rest)
      }
      const [mark, ...more] = line.content!
      const title = [...(mark.text!.length > box.length ? [{ ...mark, text: mark.text!.slice(box.length) }] : []), ...more]
      notes.push(...(title.length ? [{ ...line, content: title }] : []), ...rest)
      return []
    })
  const nodes = trim(clean(blocks))
  return { nodes, notes: trim(notes), layout }
}

export const PICTURES = ['image', 'drawing', 'model3d', 'video']
const isPicture = (n: JSONContent) => PICTURES.includes(n.type ?? '')
/** The headings a slide starts with, and the rest of it. */
export function slideHead(nodes: JSONContent[]): [JSONContent[], JSONContent[]] {
  const at = nodes.findIndex((n) => n.type !== 'heading')
  return at < 0 ? [nodes, []] : [nodes.slice(0, at), trim(nodes.slice(at))]
}

/** How a slide is laid out: as chosen, or by what's on it. */
export function layoutOf({ nodes, layout }: CutSlide): Exclude<SlideLayout, 'auto'> {
  if (layout !== 'auto') return layout
  const [, body] = slideHead(nodes)
  const pictures = body.filter(isPicture).length
  const words = body.filter((n) => !isPicture(n) && !blank(n))
  if (!body.length) return 'words'
  if (pictures !== 1) return 'plain'
  if (!words.length) return 'picture'
  const simple = words.every((n) => ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote'].includes(n.type ?? ''))
  return simple && words.reduce((n, p) => n + wordsIn(p).length, 0) <= 600 ? 'beside' : 'plain'
}

/** Where a slide's body is split over two columns: at the subheading nearest the middle (0: it has none to split at). */
export function columnSplit(body: JSONContent[]): number {
  const sizes = body.map((n) => wordsIn(n).length)
  const all = sizes.reduce((a, b) => a + b, 0)
  let best = 0
  let off = Infinity
  let before = 0
  body.forEach((n, i) => {
    if (i && n.type === 'heading' && Math.abs(all / 2 - before) < off) {
      best = i
      off = Math.abs(all / 2 - before)
    }
    before += sizes[i]
  })
  return best
}

const isDivider = (n: JSONContent) => n.type === 'horizontalRule'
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
