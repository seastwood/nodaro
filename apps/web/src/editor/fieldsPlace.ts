import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * The place for a note's fields (components/NoteFields.tsx): right under its title, which is the first line of its
 * text. Only a decoration, so nothing is added to the note; it stays the same element while you type. It looks at
 * the first line only, never at the whole note.
 */
export const FieldsPlace = Extension.create<{ place: HTMLElement | null }>({
  name: 'fieldsPlace',
  addOptions: () => ({ place: null }),
  addProseMirrorPlugins() {
    const { place } = this.options
    if (!place) return []
    return [
      new Plugin({
        key: new PluginKey('fieldsPlace'),
        props: {
          decorations: ({ doc }) => {
            const first = doc.firstChild
            // (a note that starts with a list or a picture: above it)
            const at = first?.isTextblock ? first.nodeSize : 0
            return DecorationSet.create(doc, [Decoration.widget(at, place, { key: 'fields', side: -1, stopEvent: () => true, ignoreSelection: true })])
          },
        },
      }),
    ]
  },
})
