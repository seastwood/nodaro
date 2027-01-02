import * as Y from 'yjs'
import { CANVAS_FIELD } from './canvas'
import { BOOKS_FIELD } from './bookNote'
import { FIELDS_FIELD } from './noteFields'
import { SCENE_FIELD } from './scene'
import { keepMemory } from './decks'
import { BOOK_INK, CARDS_FIELD, CONTENT_FIELD, DRAWINGS_FIELD, TRANSCRIPTS_FIELD } from './schema'

const INK_PREFIX = 'ink:'

/**
 * Make `target` (the live note) look like `source` (an older version):
 * text, drawings' ink, drawing sizes and layers and recognised text. Done as ordinary
 * edits, so it syncs to every device and merges like any other change.
 *
 * What you marked in the note's books (bookmarks, highlights, ink, stars) isn't part of its text and stays as
 * it is, and so do the versions of its scene (scene.ts): you'd lose them without seeing so. A note that's empty (brought back from a backup) gets it.
 */
export function restoreNoteContent(target: Y.Doc, source: Y.Doc) {
  target.transact(() => {
    const to = target.getXmlFragment(CONTENT_FIELD)
    const from = source.getXmlFragment(CONTENT_FIELD)
    const empty = to.length === 0
    const inBook = (drawingId: string) => drawingId.startsWith(BOOK_INK)
    if (to.length) to.delete(0, to.length)
    const nodes = from.toArray().map((n) => (n as Y.XmlElement | Y.XmlText).clone())
    if (nodes.length) to.insert(0, nodes)

    for (const key of source.share.keys()) {
      if (!key.startsWith(INK_PREFIX) || (!empty && inBook(key.slice(INK_PREFIX.length)))) continue
      const src = source.getArray(key)
      const dst = target.getArray(key)
      if (dst.length) dst.delete(0, dst.length)
      if (src.length) dst.insert(0, src.toArray())
    }

    for (const field of [DRAWINGS_FIELD, CANVAS_FIELD, TRANSCRIPTS_FIELD, CARDS_FIELD, FIELDS_FIELD]) {
      // (a version from before it had any: what's filled in now stays)
      if (field === FIELDS_FIELD && !source.share.has(field)) continue
      if ((field === CANVAS_FIELD || field === CARDS_FIELD) && !source.share.has(field) && !target.share.has(field)) continue
      const src = source.getMap(field)
      const dst = target.getMap(field)
      for (const k of [...dst.keys()]) if (!src.has(k) && !inBook(k)) dst.delete(k)
      src.forEach((v, k) => (empty || !inBook(k)) && dst.set(k, v))
    }
    if (empty) for (const field of ['bookmarks', 'highlights', BOOKS_FIELD, SCENE_FIELD]) if (source.share.has(field)) source.getMap(field).forEach((v, k) => target.getMap(field).set(k, v))
    keepMemory(target)
  })
}
