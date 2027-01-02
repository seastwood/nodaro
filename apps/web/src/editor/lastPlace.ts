import { Extension, type Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Selection, type EditorState } from '@tiptap/pm/state'

/**
 * Where you last were in a note
 * =============================
 *
 * A photo picked from the toolbar goes where you were. The note's own cursor doesn't always say: it's still at
 * the top of a note you only read, and stays behind when you go to an AI to-do's message box, or tap a to-do's
 * card without putting the cursor in its text. So that's remembered here, for insertFiles and addFiles.
 */
export type LastPlace =
  /** the cursor, in the note's text */
  | { kind: 'text' }
  /** the message box under an AI's to-do */
  | { kind: 'box'; aiId: string }
  /** a to-do tapped without the cursor going into it */
  | { kind: 'item'; el: HTMLElement }

const places = new WeakMap<Editor, LastPlace>()

/** The position before a to-do found by its AI id. */
export function itemByAiId(doc: PMNode, aiId: string): number | null {
  let at: number | null = null
  doc.descendants((n, pos) => {
    if (at !== null) return false
    if (n.type.name === 'taskItem' && n.attrs.aiId === aiId) at = pos
    return !n.isTextblock
  })
  return at
}

/** The position before a node of the note, as long as it's unchanged. */
export function posOf(doc: PMNode, node: PMNode): number | null {
  let at: number | null = null
  doc.descendants((n, pos) => {
    if (n === node) at = pos
    return at === null && !n.isTextblock
  })
  return at
}

/** The cursor is still where a note opens with it: before its first letter. */
const untouched = (editor: Editor) => editor.state.selection.empty && editor.state.selection.from === Selection.atStart(editor.state.doc).from

/** Where you last were; null: nowhere yet (or what you were in is gone). */
export function lastPlace(editor: Editor): { kind: 'text' } | { kind: 'box' | 'item'; at: number } | null {
  const p = places.get(editor)
  if (editor.view.hasFocus() && (p?.kind === 'text' || !untouched(editor))) return { kind: 'text' }
  if (!p || p.kind === 'text') return p ?? null
  if (p.kind === 'box') {
    const at = itemByAiId(editor.state.doc, p.aiId)
    // (its box can go while the to-do stays – ticked, say: then the to-do itself)
    const box = editor.view.dom.querySelector(`.ai-chat[data-ai-id="${CSS.escape(p.aiId)}"]`)
    return at === null ? null : { kind: box ? 'box' : 'item', at }
  }
  if (!editor.view.dom.contains(p.el)) return null
  try {
    // (the place just inside the item's text, then out to the item itself)
    const $in = editor.state.doc.resolve(editor.view.posAtDOM(p.el.querySelector(':scope > div') ?? p.el, 0))
    for (let d = $in.depth; d > 0; d--) if ($in.node(d).type.name === 'taskItem') return { kind: 'item', at: $in.before(d) }
  } catch {
    /* drawn again meanwhile */
  }
  return null
}

/** the lines an AI (or you, to it) wrote under a to-do */
const THREAD = /^(✅|❓|💬|🚫|↩|❔|💡|👉|🔧|🧩)/

/** Where a picture for the to-do at `at` goes: after its own text and pictures, before the replies and to-dos under it. */
export function pictureSpot(state: EditorState, at: number): number | null {
  const item = state.doc.nodeAt(at)
  if (item?.type.name !== 'taskItem') return null
  let spot = at + 1
  let end = spot
  for (let i = 0; i < item.childCount; i++) {
    const c = item.child(i)
    if (i && (/List$/.test(c.type.name) || (c.type.name === 'paragraph' && THREAD.test(c.textContent.trim())))) break
    end += c.nodeSize
    // (not after the empty lines at its end)
    if (!i || c.type.name !== 'paragraph' || c.content.size) spot = end
  }
  return spot
}

/** The end of the note, before an empty last line. */
export function endOfNote(state: EditorState): number {
  const last = state.doc.lastChild
  const size = state.doc.content.size
  return last?.type.name === 'paragraph' && !last.content.size && state.doc.childCount > 1 ? size - last.nodeSize : size
}

export const RememberPlace = Extension.create({
  name: 'rememberPlace',
  onCreate() {
    const editor = this.editor
    const dom = editor.view.dom
    const focusin = (e: FocusEvent) => {
      const t = e.target as HTMLElement
      const aiId = t.closest<HTMLElement>('.ai-chat')?.dataset.aiId
      if (aiId) places.set(editor, { kind: 'box', aiId })
      // (ticking a checkbox focuses the note too, with the cursor never put anywhere)
      else if (t === dom && !untouched(editor)) places.set(editor, { kind: 'text' })
    }
    let down: { x: number; y: number } | null = null
    const pointerdown = (e: PointerEvent) => void (down = e.isPrimary ? { x: e.clientX, y: e.clientY } : null)
    const inText = () => editor.isDestroyed || !editor.view.hasFocus() || places.set(editor, { kind: 'text' })
    // a click in the text, even before its first letter (once the editor has put the cursor there)
    const click = (e: MouseEvent) => (e.target as HTMLElement).closest('button, a, label, input, textarea, [contenteditable="false"]') || inText()
    const keydown = (e: KeyboardEvent) => e.target === dom && inText()
    const pointerup = (e: PointerEvent) => {
      const from = down
      down = null
      // (a scroll isn't a tap; a checkbox, link or other button does its own thing. With the cursor in the note, that's the place)
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 10 || editor.isDestroyed || editor.view.hasFocus()) return
      const t = e.target as HTMLElement
      // (its status and ⋯ buttons count: you're at that card)
      if (t.closest('a, label, input, textarea, .ai-chat') || (t.closest('button') && !t.closest('.ai-head'))) return
      const el = t.closest<HTMLElement>('ul[data-type="taskList"] > li')
      // (a tap in the text puts the cursor there right after: focusin says so)
      if (el) places.set(editor, { kind: 'item', el })
    }
    dom.addEventListener('focusin', focusin)
    dom.addEventListener('pointerdown', pointerdown, true)
    dom.addEventListener('pointerup', pointerup, true)
    dom.addEventListener('click', click)
    dom.addEventListener('keydown', keydown)
  },
})
