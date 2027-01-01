// The note's text styles (Title, Heading, lists…) and indenting, used by the toolbar and the editor's shortcuts.
import { indentAt } from './indent'
import { type Editor } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import { boxAround, setBox } from './boxes'
import { checklistInfo, setChecklistKind } from './checklistKind'

type StyleKey = 'title' | 'heading' | 'subheading' | 'body' | 'mono' | 'bullet' | 'numbered' | 'check' | 'list' | 'ai' | 'quote' | 'box'

export const STYLES: { key: StyleKey; label: string; className: string }[] = [
  { key: 'title', label: 'Title', className: 'st-title' },
  { key: 'heading', label: 'Heading', className: 'st-heading' },
  { key: 'subheading', label: 'Subheading', className: 'st-subheading' },
  { key: 'body', label: 'Body', className: 'st-body' },
  { key: 'mono', label: 'Monospaced', className: 'st-mono' },
  { key: 'bullet', label: '•  Bulleted list', className: 'st-body' },
  { key: 'numbered', label: '1. Numbered list', className: 'st-body' },
  { key: 'check', label: '◯  Checklist', className: 'st-body' },
  { key: 'quote', label: '▍ Block quote', className: 'st-body' },
  { key: 'box', label: '▍ Coloured box', className: 'st-body' },
]

/** Indent (1) or outdent (-1) what's at the cursor: a list item nests; other text moves a step. */

export function indent(editor: Editor, dir: 1 | -1) {
  return indentAt(editor, dir)
}

const LIST_TYPES = { bullet: 'bulletList', numbered: 'orderedList', check: 'taskList' } as const

/**
 * In a list of another kind (bullets → checklist…): the whole list changes,
 * not just the item the cursor is in.
 */
function convertWholeList(editor: Editor, key: keyof typeof LIST_TYPES): boolean {
  const { state } = editor
  const { $from } = state.selection
  for (let d = $from.depth; d > 0; d--) {
    const list = $from.node(d)
    const name = list.type.name
    if (!Object.values(LIST_TYPES).includes(name as never)) continue
    if (name === LIST_TYPES[key]) return false
    // the same items, as the other kind (each keeps its text and anything inside it)
    const itemType = key === 'check' ? state.schema.nodes.taskItem : state.schema.nodes.listItem
    const items: PMNode[] = []
    list.forEach((item) => items.push(itemType.create(key === 'check' ? { checked: false } : null, item.content)))
    const pos = $from.before(d)
    const tr = state.tr.replaceWith(pos, pos + list.nodeSize, state.schema.nodes[LIST_TYPES[key]].create(null, items))
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(state.selection.head, tr.doc.content.size))))
    editor.view.dispatch(tr)
    editor.commands.focus()
    return true
  }
  return false
}

export function applyStyle(editor: Editor, key: StyleKey) {
  // a checklist's kind: to-do (tasks) or a plain list – switched in place
  if (key === 'check' || key === 'list' || key === 'ai') {
    const info = checklistInfo(editor)
    const want = key === 'check' ? 'todo' : key
    if (info && info.kind !== want) return setChecklistKind(editor, want)
    if (!info) {
      if (!convertWholeList(editor, 'check')) editor.chain().focus().toggleTaskList().run()
      return want !== 'todo' ? setChecklistKind(editor, want) : true
    }
    return editor.chain().focus().toggleTaskList().run()
  }
  if ((key === 'bullet' || key === 'numbered') && convertWholeList(editor, key)) return true
  if (key === 'box') return setBox(editor, boxAround(editor.state) ? null : 'note')
  // (a coloured box becomes an ordinary quote)
  if (key === 'quote' && boxAround(editor.state)) return setBox(editor, null)
  const c = editor.chain().focus()
  switch (key) {
    case 'title':
      return c.setHeading({ level: 1 }).run()
    case 'heading':
      return c.setHeading({ level: 2 }).run()
    case 'subheading':
      return c.setHeading({ level: 3 }).run()
    case 'body':
      return c.setParagraph().run()
    case 'mono':
      return c.toggleCodeBlock().run()
    case 'bullet':
      return c.toggleBulletList().run()
    case 'numbered':
      return c.toggleOrderedList().run()
    case 'quote':
      return c.toggleBlockquote().run()
  }
}
