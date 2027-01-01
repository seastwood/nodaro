import type { Editor } from '@tiptap/core'
import type * as Y from 'yjs'
import { sync } from './sync'

/**
 * Tells the server which to-dos you're in
 * =======================================
 *
 * A note that keeps its AI to-dos sorted is sorted by the server (server/sortTodos.ts), which takes a to-do out and
 * puts a copy in elsewhere: the cursor in it, and a letter typed just then, would be lost. So while you're in a to-do
 * (the cursor, a selection, or the box under it), the note's connection says so, and that one stays. It's gone from
 * there by itself when this device disconnects.
 */
export function todosIn(editor: Editor): string[] {
  const { view, state } = editor
  const at = document.activeElement
  if (!at || !document.hasFocus() || !view.dom.contains(at)) return []
  const ids = new Set<string>()
  const around = (pos: number) => {
    const $pos = state.doc.resolve(pos)
    for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).attrs.aiId) ids.add($pos.node(d).attrs.aiId as string)
  }
  const { from, to } = state.selection
  around(from)
  around(to)
  state.doc.nodesBetween(from, to, (n) => void (n.attrs.aiId && ids.add(n.attrs.aiId as string)))
  // a box of its own in the note (a message to the AI, a tracker's field): the to-do around it
  if (at !== view.dom) {
    try {
      around(view.posAtDOM(at, 0))
    } catch {
      /* not a place in the note */
    }
    const box = at.closest<HTMLElement>('.ai-chat')?.dataset.aiId
    if (box)
      state.doc.descendants((n, pos) => {
        if (n.attrs.aiId === box) around(pos + 1)
        return !n.isTextblock
      })
  }
  return [...ids]
}

/**
 * Keeps the server told while this note is open. Returns how to stop.
 * (Never `sync.open` here: a second hold on the note keeps its readable copy in use when its folder is being
 * encrypted, and then the note isn't encrypted.)
 */
export function holdTodos(editor: Editor, doc: Y.Doc): () => void {
  let told = ''
  let toldTo: unknown = null
  const tell = (ids: string[]) => {
    const provider = sync.providerOf(doc)
    const key = ids.join(' ')
    // (a new connection hasn't heard anything yet)
    if (!provider || (key === told && provider === toldTo)) return
    told = key
    toldTo = provider
    provider.setAwarenessField('inTodos', ids)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = () => {
    clearTimeout(timer)
    timer = setTimeout(() => !editor.isDestroyed && tell(todosIn(editor)), 50)
  }
  const dom = editor.view.dom
  editor.on('selectionUpdate', look)
  dom.addEventListener('focusin', look)
  dom.addEventListener('focusout', look)
  window.addEventListener('focus', look)
  window.addEventListener('blur', look)
  look()
  return () => {
    clearTimeout(timer)
    editor.off('selectionUpdate', look)
    dom.removeEventListener('focusin', look)
    dom.removeEventListener('focusout', look)
    window.removeEventListener('focus', look)
    window.removeEventListener('blur', look)
    tell([])
  }
}
