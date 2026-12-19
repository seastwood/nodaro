// AI to-dos (aiTask.tsx): what the pills and the menu share – who it's by, what it waits for, its pill's label.
import type { Node as PMNode } from '@tiptap/pm/model'
import { AI_ATTRS, YOUR_AI, parseAfter, type AiStatus } from '@nodaro/core'

export const by = (a: Record<string, unknown>) => (a.aiBy as string | null) ?? 'AI'

/** What an item waits for, among the to-dos of its own note (one in another note can't be seen from here). */
interface Waits {
  /** the unfinished ones here, by their text */
  open: string[]
  /** links to to-dos in other notes */
  elsewhere: number
}
type Known = Map<string, { done: boolean; text: string }>

/** Every to-do with an id in the note: done (ticked, or done by AI) or not, and its text. */
export function knownItems(doc: PMNode): Known {
  const out: Known = new Map()
  doc.descendants((n) => {
    if (n.type.name === 'taskItem' && n.attrs.aiId) out.set(n.attrs.aiId as string, { done: Boolean(n.attrs.checked) || n.attrs.aiStatus === 'done', text: n.firstChild?.textContent.trim() ?? '' })
    return true
  })
  return out
}

export const afterOf = (a: Record<string, unknown>) => parseAfter(a.aiAfter)

export function waitsOf(a: Record<string, unknown>, known: Known): Waits {
  const w: Waits = { open: [], elsewhere: 0 }
  for (const r of afterOf(a)) {
    if (r.includes(':')) w.elsewhere++
    else {
      const k = known.get(r)
      // one that's gone doesn't hold it up
      if (k && !k.done) w.open.push(k.text || 'a to-do')
    }
  }
  return w
}

export const label = (a: Record<string, unknown>, now = Date.now(), waits: Waits = { open: [], elsewhere: 0 }): { text: string; cls: string; title: string } => {
  const l = baseLabel(a, now)
  const pri = a.aiPri === 'force' || a.aiPri === 'high' || a.aiPri === 'low' ? (a.aiPri as string) : ''
  if (l.cls === 'ready' && waits.open.length) {
    const n = waits.open.length
    return {
      text: `Waits · after ${n === 1 ? `“${clip(waits.open[0], 22)}”` : `${n} to-dos`}${pri ? ` · ${pri}` : ''}`,
      cls: 'waiting',
      title: `Starts once ${waits.open.map((t) => `“${clip(t, 60)}”`).join(', ')} ${n === 1 ? 'is' : 'are'} ticked or done – no agent picks it up before`,
    }
  }
  const elsewhere = waits.elsewhere ? ` (and only once the ${waits.elsewhere === 1 ? 'to-do' : `${waits.elsewhere} to-dos`} in another note it comes after ${waits.elsewhere === 1 ? 'is' : 'are'} finished)` : ''
  return { ...l, text: pri && (l.cls === 'ready' || l.cls === 'working') ? `${l.text} · ${pri}` : l.text, title: `${l.title}${l.cls === 'ready' ? elsewhere : ''}${pri ? ` · ${pri} priority` : ''}` }
}

const baseLabel = (a: Record<string, unknown>, now = Date.now()): { text: string; cls: string; title: string } => {
  const status = a.aiStatus as AiStatus
  const by = (a.aiBy as string | null) ?? 'AI'
  const stale = status === 'working' && typeof a.aiLease === 'number' && a.aiLease < now
  switch (status) {
    case 'ready':
      if (a.aiAsk) return { text: 'Question for AI', cls: 'ready', title: 'Waiting for an AI to answer your question – it answers under it, and the to-do comes back to you to decide' }
      return a.aiFor === YOUR_AI
        ? { text: 'Ready for your AI', cls: 'ready', title: (a.aiNote as string | null) || 'Your AI on your server answers it in the note in a moment: one reply, no tools or commands' }
        : { text: 'Ready for AI', cls: 'ready', title: 'Waiting for an agent to pick it up: an Automation (on Claude or your own Ollama model) or an AI app' }
    case 'working':
      return stale
        ? { text: 'Ready for AI', cls: 'ready', title: `${by} stopped working on it – it can be picked up again` }
        : a.aiAsk
          ? { text: `${by} answering`, cls: 'working', title: (a.aiNote as string | null) ?? `${by} is answering your question` }
          : { text: `${by} working`, cls: 'working', title: (a.aiNote as string | null) ?? `${by} is working on it` }
    case 'done':
      // finished, and something's over to you (👉 For you): it stands out until you mark it handled
      return a.aiNeeds
        ? { text: `For you · ${by}`, cls: 'needs', title: `Done by ${by} – for you: ${a.aiNeeds as string}` }
        : { text: `Done · ${by}`, cls: 'done', title: `Done by ${by}` }
    case 'dropped':
      return { text: `Dropped · ${by}`, cls: 'dropped', title: `${by} dropped it – the reason is under it` }
    case 'question':
      return { text: `${by} asks – answer`, cls: 'question', title: `${by} has a question – tap to answer` }
  }
  return { text: 'AI', cls: '', title: '' }
}

export const ATTR_NAMES = Object.values(AI_ATTRS)

export const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t)

export const imagesIn = (list: FileList | DataTransferItemList | null | undefined): File[] => {
  if (!list) return []
  const out: File[] = []
  for (const x of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = x instanceof File ? x : x.kind === 'file' ? x.getAsFile() : null
    if (f && f.type.startsWith('image/')) out.push(f.name ? f : new File([f], `picture.${f.type.split('/')[1] || 'png'}`, { type: f.type }))
  }
  return out
}
