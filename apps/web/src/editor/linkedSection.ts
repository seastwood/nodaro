import type { JSONContent } from '@tiptap/core'

export function words(n: JSONContent): string {
  return (
    n.text ??
    (n.type === 'noteLink'
      ? String(n.attrs?.label || n.attrs?.title || '')
      : (n.content ?? []).map(words).join(n.type === 'paragraph' || n.type === 'heading' ? '' : ' '))
  )
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()

// Contents copies the longest continuous text run when a heading has chips.
export function headingTarget(n: JSONContent) {
  const runs = ['']
  for (const child of n.content ?? []) {
    if (child.type === 'text') runs[runs.length - 1] += child.text
    else runs.push('')
  }
  return runs.map(tidy).reduce((a, b) => (b.length > a.length ? b : a))
}

export function section(nodes: JSONContent[], find: string, occurrence = 0) {
  if (!find) return nodes
  const matches = (s: string) => tidy(s).toLowerCase() === tidy(find).toLowerCase()
  const start = nodes.findIndex((n) => n.type === 'heading' && (matches(headingTarget(n)) || matches(words(n))) && occurrence-- === 0)
  if (start < 0) return null
  const level = nodes[start].attrs?.level ?? 1
  const next = nodes.findIndex((n, i) => i > start && n.type === 'heading' && (n.attrs?.level ?? 1) <= level)
  return nodes.slice(start, next < 0 ? undefined : next)
}
