import { Extension } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { isCard, isGo } from './aiShared'

/**
 * The checklist item the cursor is in (the innermost, with text on its first line):
 * where ItemCopyButton shows its Copy button – and, when it can be handed to AI
 * there, the Ready for AI button beside it. `item` is the position just inside the item.
 */
export function itemHere(state: EditorState): { item: number; end: number; ai: boolean } | null {
  const { selection } = state
  if (!selection.empty) return null
  const $pos = selection.$from
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d)
    if (node.type.name !== 'taskItem') continue
    const first = node.firstChild
    if (!first?.isTextblock || !first.content.size) return null
    const list = $pos.node(d - 1)
    // an AI card has them in its header (aiHead.ts)
    if (isCard(node, list) || isGo(state.doc, node, $pos.before(d))) return null
    // the Ready for AI button beside it: in a to-do list that already holds an AI to-do (checklistKind.ts). In a plain to-do list it's in the ⋯ menu, keeping the list simple.
    const ai = !node.attrs.aiStatus && list?.type.name === 'taskList' && list.attrs.kind !== 'list' && hasAiItem(list)
    const item = $pos.start(d)
    return { item, end: item + first.nodeSize - 1, ai }
  }
  return null
}

/** Does this list hold a to-do handed to AI (directly in it)? */
function hasAiItem(list: PMNode): boolean {
  let found = false
  list.forEach((c) => void (c.attrs.aiStatus && (found = true)))
  return found
}

const key = new PluginKey('itemButtonsRoom')

/**
 * Room for the item's buttons on its first line only (styles/checklist-items.css: li.item-here): the
 * rest of the item – and every other item – runs to the right edge of the note.
 */
export const ItemButtonsRoom = Extension.create({
  name: 'itemButtonsRoom',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        props: {
          decorations(state) {
            const at = itemHere(state)
            if (!at) return null
            const from = at.item - 1
            const node = state.doc.nodeAt(from)
            if (!node) return null
            return DecorationSet.create(state.doc, [Decoration.node(from, from + node.nodeSize, { class: at.ai ? 'item-here two' : 'item-here' })])
          },
        },
      }),
    ]
  },
})
