import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { REPLY_AT, SKILL_IDEA, getNotes } from '@nodaro/core'
import { workspaceDoc } from '../lib/workspace'

/**
 * When a reply was written
 * ========================
 *
 * The lines under an AI to-do (results, questions, your answers) carry the time they were written, in a hidden
 * attribute (core REPLY_AT), and aiReplies.ts shows it above each, like in a chat. A result note says under its
 * title when it was finished. Both are drawn, not text in the note: searching and copying stay as they were.
 */

const finite = (v: unknown): number | null => {
  const n = v === null || v === undefined || v === '' ? NaN : Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}
export const replyAt = (node: PMNode) => finite(node.attrs[REPLY_AT])

// (kept: making one is slow, and these are drawn as you type)
const TIME = { hour: 'numeric', minute: '2-digit' } as const
const DAY = { weekday: 'short', day: 'numeric', month: 'short' } as const
const time = new Intl.DateTimeFormat(undefined, TIME)
const day = new Intl.DateTimeFormat(undefined, { ...DAY, ...TIME })
const full = new Intl.DateTimeFormat(undefined, { ...DAY, year: 'numeric', ...TIME })

/** "Today 02:43", "Yesterday 02:43", "Thu 24 Dec, 02:43" – with the year when it's another one. */
export function whenLabel(at: number, now = Date.now()): string {
  const d = new Date(at)
  const n = new Date(now)
  if (d.toDateString() === n.toDateString()) return `Today ${time.format(d)}`
  if (d.toDateString() === new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).toDateString()) return `Yesterday ${time.format(d)}`
  return (d.getFullYear() === n.getFullYear() ? day : full).format(d)
}
export const fullWhen = (at: number) => full.format(new Date(at))

/** When a note was made; null: not known here (gone, or locked). */
export const noteMadeAt = (noteId: string): number | null => finite(getNotes(workspaceDoc).get(noteId)?.get('createdAt'))

/** A result note's own last lines: "Written by … for the to-do [[…]] in [[…]]" (older ones: "for [[…]]"); "Asked by …": a long question. */
function resultTime(doc: PMNode, noteId: string | null): { at: number; asked: boolean } | null {
  if (doc.firstChild?.type.name !== 'heading') return null
  for (let i = doc.childCount - 1; i > 0; i--) {
    const p = doc.child(i)
    if (p.type.name !== 'paragraph' || !/^(Written|Asked) by .+ for\b/.test(p.textContent)) continue
    let link = false
    p.forEach((c) => (link ||= c.type.name === 'noteLink'))
    if (!link) continue
    const at = replyAt(p) ?? (noteId ? noteMadeAt(noteId) : null)
    return at ? { at, asked: p.textContent.startsWith('Asked') } : null
  }
  return null
}

function finishedLine(doc: PMNode, noteId: string | null): DecorationSet {
  const when = resultTime(doc, noteId)
  if (!when) return DecorationSet.empty
  const text = `${when.asked ? 'Asked' : 'Finished'} ${fullWhen(when.at)}`
  const line = () => {
    const el = document.createElement('div')
    el.className = 'result-when'
    el.contentEditable = 'false'
    el.textContent = text
    return el
  }
  return DecorationSet.create(doc, [Decoration.widget(doc.firstChild!.nodeSize, line, { side: -1, ignoreSelection: true, key: `result-when:${text}` })])
}

export const ReplyTime = Extension.create<{ noteId: string | null }>({
  name: 'replyTime',
  addOptions: () => ({ noteId: null }),
  addGlobalAttributes() {
    return [{ types: ['paragraph'], attributes: { [REPLY_AT]: { default: null, rendered: false, keepOnSplit: false }, [SKILL_IDEA]: { default: null, rendered: false, keepOnSplit: false } } }]
  },
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>('resultWhen')
    const { noteId } = this.options
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => finishedLine(state.doc, noteId),
          apply: (tr, old) => (tr.docChanged ? finishedLine(tr.doc, noteId) : old),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ]
  },
})
