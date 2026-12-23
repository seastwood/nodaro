import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { TableMap, addColumnAfter, addRowAfter } from '@tiptap/pm/tables'
import { deleteBlockAt, deleteColumnOrTable, deleteRowOrTable, withUndoToast } from './removeBlock'

const key = new PluginKey('tableTools')

type Cmd = (state: EditorState, dispatch?: EditorView['dispatch']) => boolean

/**
 * Buttons under each table: "+ Row" and "+ Column" (at the end of the table), "Delete table"
 * (always there: a table holding only trackers or pictures has nowhere to put a cursor), and
 * "Delete row" / "Delete column" (the one the cursor is in) while the cursor is in
 * that table. Before, the only way was the toolbar's table menu, which on a phone
 * is under More formatting and only there while the cursor is in a table, so
 * adding or deleting rows looked impossible. Hidden in read-only notes (styles/checklist-items.css).
 */
export const TableTools = Extension.create({
  name: 'tableTools',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        props: {
          decorations(state) {
            const widgets: Decoration[] = []
            const { from } = state.selection
            state.doc.descendants((node, pos) => {
              if (node.type.spec.tableRole === 'table') {
                const end = pos + node.nodeSize
                const inside = from > pos && from < end
                widgets.push(
                  Decoration.widget(end, (view, getPos) => tools(view, getPos, inside), {
                    side: -1,
                    key: `table-tools-${inside ? 'in' : 'out'}`,
                    ignoreSelection: true,
                  }),
                )
                return false
              }
              return node.isBlock && !node.isTextblock
            })
            return DecorationSet.create(state.doc, widgets)
          },
        },
      }),
    ]
  },
})

/** the table that ends at `end` (the widget's position), with where it starts */
function tableBefore(state: EditorState, end: number) {
  const $end = state.doc.resolve(end)
  const table = $end.nodeBefore
  if (!table || table.type.spec.tableRole !== 'table') return null
  return { table, start: end - table.nodeSize }
}

/** runs `cmd` with the cursor put in the table's cell number `which` (TableMap order) first */
function inCell(view: EditorView, end: number, which: (m: TableMap) => number, cmd: Cmd) {
  const t = tableBefore(view.state, end)
  if (!t) return
  const map = TableMap.get(t.table)
  const cellPos = t.start + 1 + map.map[which(map)]
  moveTo(view, cellPos)
  cmd(view.state, view.dispatch)
}

const ICON_PLUS =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
const ICON_MINUS =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>'

function tools(view: EditorView, getPos: () => number | undefined, inside: boolean) {
  const row = document.createElement('div')
  row.className = 'table-tools'
  row.contentEditable = 'false'
  const button = (label: string, aria: string, icon: string, run: (end: number) => void, danger = false) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = `table-tools-button${danger ? ' del' : ''}`
    b.setAttribute('aria-label', aria)
    b.innerHTML = `${icon}<span>${label}</span>`
    // keep the note's focus (and the phone's keyboard) while the finger is down
    b.addEventListener('mousedown', (e) => e.preventDefault())
    b.addEventListener('click', (e) => {
      e.preventDefault()
      if (!view.editable) return
      const end = getPos()
      if (end == null) return
      const was = view.hasFocus()
      run(end)
      // deleting doesn't bring up a phone's keyboard that wasn't there
      if (!danger || was) view.focus()
    })
    row.append(b)
  }
  // a new row goes at the bottom, a new column at the right, with the cursor in it
  button('Row', 'Add a row at the bottom of this table', ICON_PLUS, (end) => {
    inCell(view, end, (m) => m.map.length - 1, addRowAfter)
    // the cursor is still in the old last row: put it in the new row's first cell
    const t = tableAround(view)
    if (!t) return
    const m = TableMap.get(t.table)
    moveTo(view, t.start + 1 + m.map[m.map.length - m.width])
  })
  button('Column', 'Add a column at the right of this table', ICON_PLUS, (end) => inCell(view, end, (m) => m.width - 1, addColumnAfter))
  if (inside) {
    button('Delete row', 'Delete the row the cursor is in', ICON_MINUS, () => deleteRowOrTable(view.state, view.dispatch), true)
    button('Delete column', 'Delete the column the cursor is in', ICON_MINUS, () => deleteColumnOrTable(view.state, view.dispatch), true)
  }
  button(
    'Delete table',
    'Delete this whole table',
    ICON_MINUS,
    (end) => {
      const t = tableBefore(view.state, end)
      if (t) withUndoToast(view, 'Table deleted', () => view.dispatch(deleteBlockAt(view.state.tr, t.start)))
    },
    true,
  )
  return row
}

/** the table the cursor is in */
function tableAround(view: EditorView) {
  const $from = view.state.selection.$from
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d)
    if (n.type.spec.tableRole === 'table') return { table: n, start: $from.before(d) }
  }
  return null
}

function moveTo(view: EditorView, cellPos: number) {
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(cellPos + 1))))
}
