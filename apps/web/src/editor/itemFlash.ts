import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

/**
 * A moment's glow on a to-do that was gone to. Drawn by the editor: a class put on the item
 * by hand goes at once, as the editor redraws an item that was changed from outside.
 */
const key = new PluginKey<DecorationSet>('itemFlash')
const timers = new WeakMap<EditorView, ReturnType<typeof setTimeout>>()

export const itemFlashPlugin = () =>
  new Plugin<DecorationSet>({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        const at = tr.getMeta(key) as number | null | undefined
        if (at === undefined) return set.map(tr.mapping, tr.doc)
        const node = at === null ? null : tr.doc.nodeAt(at)
        return node ? DecorationSet.create(tr.doc, [Decoration.node(at!, at! + node.nodeSize, { class: 'item-flash' })]) : DecorationSet.empty
      },
    },
    props: { decorations: (state) => key.getState(state) },
  })

/** Flash the item at `pos` (again, when it's already flashing). */
export function flashItem(view: EditorView, pos: number) {
  clearTimeout(timers.get(view))
  const set = (at: number | null) => view.dispatch(view.state.tr.setMeta(key, at).setMeta('addToHistory', false))
  set(null)
  void view.dom.offsetWidth
  set(pos)
  timers.set(
    view,
    setTimeout(() => !view.isDestroyed && set(null), 1700),
  )
}
