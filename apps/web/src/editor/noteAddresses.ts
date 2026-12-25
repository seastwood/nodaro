import { Extension } from '@tiptap/core'
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import { ownNoteLink } from '../lib/appLinks'
import { savedWords } from '../lib/liveItems'
import { noteDetails } from '../lib/workspace'

/**
 * Pasted addresses of your own notes
 * ==================================
 *
 * A copied link pasted as plain text is a web address (https://notes.example.com/#note=…), which starts
 * with a domain or IP that can change. When it goes to a note that's here, it's pasted as a note link
 * (noteLink.tsx), which keeps only the ids.
 */

// (punctuation after it isn't part of it)
const ADDRESS = /https?:\/\/[^\s<>"#]+#note=[a-z0-9]{8,64}(?:&find=(?:[^&\s<>"]*[^&\s<>".,;:!?)\]])?|&item=[a-z0-9]{6,64})?(?![\w&=-])/gi

/** A text node, with the addresses in it as note links. */
function linked(node: PMNode): PMNode[] {
  const text = node.text!
  const type = node.type.schema.nodes.noteLink
  const link = node.marks.find((m) => m.type.name === 'link')
  // code stays as it is, and so do a link's own words (it still opens here: linkOpener.ts)
  if (!type || node.marks.some((m) => m.type.name === 'code') || (link && link.attrs.href !== text)) return [node]
  const out: PMNode[] = []
  let last = 0
  for (const m of text.matchAll(ADDRESS)) {
    const to = ownNoteLink(m[0])
    const note = to && noteDetails(to.noteId)
    // (a to-do outlives the note it was in)
    if (!note || (note.trashedAt && !to.item)) continue
    if (m.index > last) out.push(node.cut(last, m.index))
    const words = savedWords(to.noteId, '', note.title)
    // (a to-do's link shows its text as it is now)
    out.push(type.create({ noteId: to.noteId, title: words.title, ...(to.item ? { label: words.label, item: to.item, auto: true } : { find: to.find ?? '' }) }))
    last = m.index + m[0].length
  }
  if (!out.length) return [node]
  if (last < text.length) out.push(node.cut(last))
  return out
}

export function withNoteLinks(content: Fragment): Fragment {
  const out: PMNode[] = []
  content.forEach((n) => {
    if (n.isText) out.push(...linked(n))
    else out.push(n.type.spec.code || !n.childCount ? n : n.copy(withNoteLinks(n.content)))
  })
  return Fragment.from(out)
}

export const NoteAddresses = Extension.create({
  name: 'noteAddresses',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          transformPasted: (slice, view) => {
            const { selection } = view.state
            if (selection.$from.parent.type.spec.code) return slice
            // an address pasted over selected words makes those words the link
            if (!selection.empty && !/\s/.test(slice.content.textBetween(0, slice.content.size, ' ', ' ').trim())) return slice
            return new Slice(withNoteLinks(slice.content), slice.openStart, slice.openEnd)
          },
        },
      }),
    ]
  },
})
