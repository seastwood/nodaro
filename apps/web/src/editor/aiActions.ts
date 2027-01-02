// AI to-dos (aiTask.tsx): what the pill menu and the box do to the item – hand it to AI, answer, follow up, order it.
import type { Editor } from '@tiptap/react'
import type { Node as PMNode } from '@tiptap/pm/model'
import { isDecision, AI_ATTRS, ASK_PREFIX, FOLLOW_UP_PREFIX, MESSAGE_PREFIX, REPLY_AT, YOUR_AI, doneByYou, newId } from '@nodaro/core'
import { api } from '../lib/api'
import { showToast } from '../lib/toast'
export { startNow } from '../lib/aiStart'
import { afterOf, ATTR_NAMES } from './aiShared'
import { questionsOf, type Question } from './aiQuestions'

/** Change the AI attributes of the item with this task id. */
export function patchItem(editor: Editor, aiId: string, patch: Record<string, unknown>) {
  const { state } = editor
  let found = -1
  state.doc.descendants((n, pos) => {
    if (found >= 0) return false
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) found = pos
    return true
  })
  if (found < 0) return
  const node = state.doc.nodeAt(found)!
  editor.view.dispatch(state.tr.setNodeMarkup(found, undefined, { ...node.attrs, ...patch }))
}

/** No longer for AI: its state goes, but not its id, order or priority (other to-dos may wait for it). */
const KEPT: string[] = [AI_ATTRS.id, AI_ATTRS.after, AI_ATTRS.priority, AI_ATTRS.order, AI_ATTRS.from, AI_ATTRS.model, AI_ATTRS.kind]
export const cleared = (attrs: Record<string, unknown>, text: string): Record<string, unknown> => ({
  ...Object.fromEntries(ATTR_NAMES.filter((a) => !KEPT.includes(a)).map((a) => [a, null])),
  // (you just said no: it's yours now, instead of waiting for your go-ahead)
  ...((attrs.aiFrom || isDecision(text)) && (!attrs.board || attrs.board === 'waiting') ? { board: 'todo' } : {}),
})
export const readyAgain = (attrs: Record<string, unknown>) => ({
  aiStatus: 'ready',
  aiId: (attrs.aiId as string | null) ?? newId(),
  aiAt: Date.now(),
  aiLease: null,
  aiKey: null,
  aiNote: null,
  // handed to AI to do (not only asked about)
  aiAsk: null,
  // back with AI: what was for you is settled
  aiNeeds: null,
  aiLater: null,
  aiLaterWhy: null,
  checked: false,
})

/** "Mark as done": ticked and done by you; a repeating one is only ticked (which moves it on, dueDate.tsx) and is AI's no more. */
export function markedDone(editor: Editor, aiId: string): Record<string, unknown> {
  const repeats = repeatsItem(editor, aiId)
  const attrs = Object.fromEntries(Object.entries(doneByYou()).map(([k, v]) => [AI_ATTRS[k as keyof typeof AI_ATTRS], repeats ? null : v]))
  return { ...attrs, checked: true }
}

/** Does this to-do have a repeating date of its own? */
export function repeatsItem(editor: Editor, aiId: string): boolean {
  let repeats = false
  editor.state.doc.descendants((n) => {
    if (n.type.name !== 'taskItem' || n.attrs.aiId !== aiId) return true
    // (its own date, not one of a to-do inside it)
    n.descendants((c) => {
      if (c.type.name === 'dueDate' && c.attrs.repeat) repeats = true
      return !['taskList', 'bulletList', 'orderedList'].includes(c.type.name)
    })
    return false
  })
  return repeats
}

/** A line's text, with its note links kept as links (a dialog shows them tappable; textContent drops them). */
export type LinePart = string | { noteId: string; title: string; label: string; find: string; item: string }

/** The AI's question on this item (the last ❓ line under it). */
export const questionOf = (editor: Editor, aiId: string) => lastLine(editor, aiId, /^❓\s*/)
/** The AI's last reply on this item (✅ done, 🚫 dropped). */
export const replyOf = (editor: Editor, aiId: string) => lastLine(editor, aiId, /^(✅|🚫)\s*/)

/** A paragraph as text and links; the first text loses what `re` matches (the ❓ mark). */
export function partsOf(para: PMNode, re?: RegExp): LinePart[] {
  const out: LinePart[] = []
  para.forEach((n) => {
    if (n.type.name === 'noteLink' && n.attrs.noteId)
      out.push({ noteId: n.attrs.noteId, title: n.attrs.title || 'note', label: n.attrs.label || '', find: n.attrs.find || '', item: n.attrs.item || '' })
    else if (n.isText) {
      const last = out[out.length - 1]
      if (typeof last === 'string') out[out.length - 1] = last + n.text
      else out.push(n.text ?? '')
    } else if (n.type.name === 'hardBreak') out.push('\n')
  })
  if (re && typeof out[0] === 'string') out[0] = out[0].trimStart().replace(re, '')
  return out
}

/** The questions in its last ❓, with answers to tap. */
export function askedOf(editor: Editor, aiId: string): Question[] {
  let out: Question[] = []
  editor.state.doc.descendants((n) => {
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) out = questionsOf(n)
    return !out.length
  })
  return out
}

/** The item's own line. */
export function itemTextOf(editor: Editor, aiId: string): string {
  let t = ''
  editor.state.doc.descendants((n) => {
    if (t) return false
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) t = n.firstChild?.textContent.trim() ?? ''
    return !t
  })
  return t
}

function lastLine(editor: Editor, aiId: string, re: RegExp): LinePart[] {
  let q: LinePart[] = []
  editor.state.doc.descendants((n) => {
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) {
      n.forEach((c) => {
        if (c.type.name === 'paragraph' && re.test(c.textContent.trim())) q = partsOf(c, re)
      })
      return false
    }
    return true
  })
  return q
}

/** Answer the AI's question: the answer goes under it (the AI reads it when it claims the item again), and it's ready for AI again. */
export function answerItem(editor: Editor, aiId: string, answer: string, pictures: PMNode[] = []) {
  const { state } = editor
  let found = -1
  state.doc.descendants((n, pos) => {
    if (found >= 0) return false
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) found = pos
    return true
  })
  if (found < 0) return
  const node = state.doc.nodeAt(found)!
  const para = state.schema.nodes.paragraph.create({ [REPLY_AT]: Date.now() }, [state.schema.text('💬 Answer: '), ...lines(state.schema, answer || '(what’s below)')])
  const tr = state.tr.insert(found + node.nodeSize - 1, [para, ...pictures])
  // an AI asking back about your question: still only a question
  tr.setNodeMarkup(found, undefined, { ...node.attrs, ...readyAgain(node.attrs), aiAsk: node.attrs.aiAsk ?? null })
  editor.view.dispatch(tr)
}

/** Tell the agent working on it something: a 💬 Message line under it (update_task and complete_task show it to the agent). */
export function messageItem(editor: Editor, aiId: string, text: string, pictures: PMNode[] = []) {
  const { state } = editor
  let found = -1
  state.doc.descendants((n, pos) => {
    if (found >= 0) return false
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) found = pos
    return true
  })
  if (found < 0) return
  const node = state.doc.nodeAt(found)!
  const para = state.schema.nodes.paragraph.create({ [REPLY_AT]: Date.now() }, [state.schema.text(`${MESSAGE_PREFIX} `), ...lines(state.schema, text || '(what’s below)')])
  editor.view.dispatch(state.tr.insert(found + node.nodeSize - 1, [para, ...pictures]))
}

/**
 * Ask about a to-do before deciding on it (one an AI filed for you, "Decide: …"): a ❔ Question line under it, and
 * it's Ready for AI as a question only (aiAsk). The AI answers under it and hands it back, not ticked (see ASK_PREFIX).
 */
export function askItem(editor: Editor, aiId: string, question: string, pictures: PMNode[] = []) {
  const { state } = editor
  let found = -1
  state.doc.descendants((n, pos) => {
    if (found >= 0) return false
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) found = pos
    return true
  })
  if (found < 0) return
  const node = state.doc.nodeAt(found)!
  const para = state.schema.nodes.paragraph.create({ [REPLY_AT]: Date.now() }, [state.schema.text(`${ASK_PREFIX} `), ...lines(state.schema, question || '(what’s below)')])
  const tr = state.tr.insert(found + node.nodeSize - 1, [para, ...pictures])
  tr.setNodeMarkup(found, undefined, { ...node.attrs, ...readyAgain(node.attrs), aiAsk: '1', aiFor: node.attrs.aiFor ?? null })
  editor.view.dispatch(tr)
}


/** Text with line breaks as a paragraph's content (hardBreaks between the lines). */
export function lines(schema: Editor['state']['schema'], text: string) {
  const out: PMNode[] = []
  text.split(/\r?\n/).forEach((l, i) => {
    if (i) out.push(schema.nodes.hardBreak.create())
    if (l) out.push(schema.text(l))
  })
  return out
}

/**
 * Follow up on what the AI did: a 💬 Follow-up line under the same to-do, and it's Ready for AI again (for the same
 * AI) – so the trail stays one thread (prompt → ✅ → 💬 → ✅…) instead of a new item quoting the old one. The agent
 * that claims it is told to do the follow-up (core FOLLOW_UP_PREFIX / followUpOf).
 */
export function followUp(editor: Editor, aiId: string, reply: string, pictures: PMNode[] = []) {
  const { state } = editor
  let found = -1
  state.doc.descendants((n, pos) => {
    if (found >= 0) return false
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) found = pos
    return true
  })
  if (found < 0) return
  const node = state.doc.nodeAt(found)!
  const para = state.schema.nodes.paragraph.create({ [REPLY_AT]: Date.now() }, [state.schema.text(`${FOLLOW_UP_PREFIX} `), ...lines(state.schema, reply || '(what’s below)')])
  const tr = state.tr.insert(found + node.nodeSize - 1, [para, ...pictures])
  tr.setNodeMarkup(found, undefined, { ...node.attrs, ...readyAgain(node.attrs), aiFor: node.attrs.aiFor ?? null })
  // (not scrolled to the note's cursor: that's wherever you last wrote in the text, maybe far from this box)
  editor.view.dispatch(tr)
}

/**
 * Go ahead with a to-do you were asked to decide on: Ready for AI to do it (not only a question). What you wrote goes
 * under it as a 💬 Follow-up line, so the AI that takes it reads it as its instructions.
 */
export function doItem(editor: Editor, aiId: string, text: string, pictures: PMNode[] = []) {
  if (text || pictures.length) return followUp(editor, aiId, text, pictures)
  let attrs: Record<string, unknown> | null = null
  editor.state.doc.descendants((n) => {
    if (attrs) return false
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) attrs = n.attrs
    return true
  })
  if (attrs) patchItem(editor, aiId, { ...readyAgain(attrs), aiFor: (attrs as Record<string, unknown>).aiFor ?? null })
}

/** Is this item a to-do (not in a checklist you tick through), and not handed to AI yet? */
export function canHandToAi(editor: Editor, itemPos: number): boolean {
  const $p = editor.state.doc.resolve(itemPos)
  const item = $p.parent
  if (item.type.name !== 'taskItem' || item.attrs.aiStatus) return false
  const list = $p.node($p.depth - 1)
  return list?.type.name === 'taskList' && list.attrs.kind !== 'list'
}

/** Mark the to-do item at this position (inside it) Ready for AI – any AI app's, or your AI's. */
export function handToAi(editor: Editor, itemPos: number, yourAi = false) {
  const $p = editor.state.doc.resolve(itemPos)
  const at = $p.before($p.depth)
  const node = editor.state.doc.nodeAt(at)
  if (!node || node.type.name !== 'taskItem') return
  editor.view.dispatch(editor.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, ...readyAgain(node.attrs), aiFor: yourAi ? YOUR_AI : null }))
}

/** Every open to-do in the note (not in checklists) not handed to AI yet: Ready for AI (or your AI). Returns how many. */
export function handAllToAi(editor: Editor, yourAi = false): number {
  const { state } = editor
  const tr = state.tr
  let n = 0
  state.doc.descendants((node, pos, parent) => {
    if (node.type.name === 'taskList' && node.attrs.kind === 'list') return false
    if (node.type.name === 'taskItem' && parent?.type.name === 'taskList' && !node.attrs.checked && !node.attrs.aiStatus && node.firstChild?.textContent.trim()) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...readyAgain(node.attrs), aiFor: yourAi ? YOUR_AI : null })
      n++
    }
    return true
  })
  if (n) editor.view.dispatch(tr)
  return n
}

/** The to-dos of the note this one could come after (not itself), and whether it already does. */
export function orderChoices(editor: Editor, aiId: string): { pos: number; id: string | null; text: string; done: boolean; chosen: boolean; loops: boolean }[] {
  const { doc } = editor.state
  let self: PMNode | null = null
  const all: { pos: number; node: PMNode }[] = []
  doc.descendants((n, pos) => {
    if (n.type.name !== 'taskItem') return true
    if (n.attrs.aiId === aiId) self = n
    else if (n.firstChild?.textContent.trim()) all.push({ pos, node: n })
    return true
  })
  if (!self) return []
  const after = new Set(afterOf((self as PMNode).attrs))
  // what each to-do here comes after: one that (however far down) comes after this one would make a loop
  const edges = new Map<string, string[]>()
  doc.descendants((n) => {
    if (n.type.name === 'taskItem' && n.attrs.aiId) edges.set(n.attrs.aiId as string, afterOf(n.attrs).filter((r) => !r.includes(':')))
    return true
  })
  const reaches = (from: string) => {
    const seen = new Set<string>()
    const stack = [from]
    while (stack.length) {
      const cur = stack.pop()!
      if (cur === aiId) return true
      if (seen.has(cur)) continue
      seen.add(cur)
      stack.push(...(edges.get(cur) ?? []))
    }
    return false
  }
  return all
    .map(({ pos, node }) => {
      const id = (node.attrs.aiId as string | null) ?? null
      return { pos, id, text: node.firstChild!.textContent.trim(), done: Boolean(node.attrs.checked) || node.attrs.aiStatus === 'done', chosen: Boolean(id && after.has(id)), loops: Boolean(id && reaches(id)) }
    })
    .filter((c) => c.chosen || !c.done)
}

/** Make the item come after the to-do at `pos` (giving that one an id if it has none), or no longer. */
export function toggleAfter(editor: Editor, aiId: string, pos: number) {
  const { state } = editor
  const target = state.doc.nodeAt(pos)
  if (!target || target.type.name !== 'taskItem') return
  const tr = state.tr
  let tid = target.attrs.aiId as string | null
  if (!tid) {
    tid = newId()
    tr.setNodeMarkup(pos, undefined, { ...target.attrs, aiId: tid })
  }
  let selfPos = -1
  state.doc.descendants((n, p) => {
    if (selfPos >= 0) return false
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) selfPos = p
    return true
  })
  if (selfPos < 0) return
  const self = state.doc.nodeAt(selfPos)!
  const list = afterOf(self.attrs)
  const next = list.includes(tid) ? list.filter((r) => r !== tid) : [...list, tid]
  tr.setNodeMarkup(selfPos, undefined, { ...self.attrs, aiAfter: next.length ? next.join(' ') : null })
  editor.view.dispatch(tr)
}
