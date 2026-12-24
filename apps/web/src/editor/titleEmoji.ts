import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { findEmoji } from '../lib/emoji'

/** Marks the emoji in the note's title, so a gradient title keeps them as pictures (styles/folder-look.css). */
function decorate(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  const title = doc.firstChild
  if (title?.isTextblock && !title.type.spec.code)
    title.forEach((node, offset) => {
      // + 1: past the title's own start
      for (const { from, to } of findEmoji(node.text ?? '')) decos.push(Decoration.inline(1 + offset + from, 1 + offset + to, { class: 'emoji' }))
    })
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

export const TitleEmoji = Extension.create({
  name: 'titleEmoji',
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>('titleEmoji')
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => decorate(state.doc),
          apply: (tr, old) => (tr.docChanged ? decorate(tr.doc) : old),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ]
  },
})
