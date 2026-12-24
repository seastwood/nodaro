import { noteDocName, type OrderEntry } from '@nodaro/core'
import { exportBundle, noteBundle, safeFileName, type NoteBundle } from './noteBundle'
import { documentHtml, noteContent, noteSection, printHtml, splitTitle } from './printNote'
import { sectionMarkdown } from './sectionMarkdown'
import { sync } from './sync'

/** Notes read in order, handed over as one document. Loaded with the page they're read on, not at start. */

/** A note's document, brought up to date with the server first (another device may have changed it; offline: as it is here). */
export async function withNote<T>(noteId: string, use: (doc: Parameters<typeof noteContent>[0]) => Promise<T>): Promise<T> {
  const { handle, close } = sync.open(noteDocName(noteId))
  try {
    await handle.loaded
    await handle.settle(5000)
    return await use(handle.doc)
  } finally {
    close()
  }
}

/** Print everything as one document (or a PDF). `onStep`: how many notes are done. */
export async function printInOrder(title: string, entries: OrderEntry[], onStep: (done: number) => void) {
  const sections: Parameters<typeof documentHtml>[1] = []
  let done = 0
  for (const e of entries) {
    if (e.kind === 'folder') {
      if (!e.closed) sections.push({ title: e.folder.name, depth: e.depth })
      continue
    }
    const s = await withNote(e.note.id, (doc) => noteSection(doc, e.note.title || 'Untitled', 'paper'))
    sections.push({ ...s, depth: e.depth })
    onStep(++done)
  }
  await printHtml(documentHtml(title, sections), title)
}

/** Everything as one Markdown file, with its pictures and files beside it. */
export async function exportInOrder(title: string, entries: OrderEntry[], onStep: (done: number) => void) {
  const all: NoteBundle = { title: safeFileName(title), md: `# ${title}\n`, files: [], missing: 0 }
  let done = 0
  for (const e of entries) {
    if (e.kind === 'folder') {
      if (!e.closed) all.md += `\n${'#'.repeat(Math.min(6, e.depth + 2))} ${e.folder.name}\n`
      continue
    }
    const { titled, b } = await withNote(e.note.id, async (doc) => ({
      titled: Boolean(splitTitle(noteContent(doc)).title),
      b: await noteBundle(e.note.id, e.note.title, { prefix: `${e.number}-` }),
    }))
    all.md += `\n${sectionMarkdown(b.md, titled, e.note.title || 'Untitled', e.depth + 2)}\n`
    all.files.push(...b.files)
    all.missing += b.missing
    onStep(++done)
  }
  return exportBundle(all)
}
