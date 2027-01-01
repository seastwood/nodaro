import { boxMark, type BoxMark } from './boxes'

// (apart from boxes.ts, which every start loads)
interface Tok {
  type: string
  raw?: string
  text?: string
  tokens?: Tok[]
}

/**
 * A quote read from Markdown (marked's tokens): when it's a box, its first line as a paragraph of its
 * own, as Markdown runs it together with the text on the next line. Null: an ordinary quote.
 */
export function boxTokens<T extends { type: string }>(tokens: T[]): { box: BoxMark; tokens: T[] } | null {
  const [first, ...others] = tokens as unknown as Tok[]
  const line = first?.type === 'paragraph' ? first.tokens : undefined
  const box = line?.[0]?.type === 'text' ? boxMark(line[0].text ?? '') : null
  if (!line || !box) return null
  const para = (inside: Tok[]) => ({ ...first, tokens: inside })
  for (const [i, t] of line.entries()) {
    const at = t.type === 'br' ? 0 : t.type === 'text' ? (t.text ?? '').indexOf('\n') : -1
    if (at < 0) continue
    const part = (s: string): Tok[] => (s ? [{ type: 'text', raw: s, text: s }] : [])
    const head = [...line.slice(0, i), ...(t.type === 'br' ? [] : part(t.text!.slice(0, at).trimEnd()))]
    const body = [...(t.type === 'br' ? [] : part(t.text!.slice(at + 1))), ...line.slice(i + 1)]
    return { box, tokens: [para(head), ...(body.length ? [para(body)] : []), ...others] as unknown as T[] }
  }
  return { box, tokens }
}
