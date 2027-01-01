import { openSection } from './sectionFold'
import { type Editor } from '@tiptap/core'
import { addAttachment, fitsUpload } from '../lib/attachments'
import { NodeSelection } from '@tiptap/pm/state'
import { asBookFile } from '../lib/bookFile'
import { showToast } from '../lib/toast'
import { endOfNote, lastPlace, pictureSpot } from './lastPlace'

/**
 * Put files in the note (pictures, recordings, other files): kept on this device, synced later. They go at `at`,
 * at the cursor whatever else ('cursor': a paste), in the to-do `at.item` finds, or where you last were (lastPlace.ts) – with the cursor nowhere yet, at the end
 * of the note. Returns their attachment ids, one for each file (null: it couldn't be added).
 */
export async function insertFiles(editor: Editor, files: File[], at?: number | 'cursor' | { item: () => number | null }): Promise<(string | null)[]> {
  const nodes: { type: string; attrs: Record<string, unknown> }[] = []
  const ids: (string | null)[] = []
  let failed = 0
  const fits = new Set(fitsUpload(files))
  for (const given of files) {
    if (!fits.has(given)) {
      ids.push(null)
      continue
    }
    const f = asBookFile(given)
    let attachmentId: string
    try {
      attachmentId = await addAttachment(f, f.name)
    } catch (e) {
      console.warn('Couldn’t keep a file', e)
      failed++
      ids.push(null)
      continue
    }
    ids.push(attachmentId)
    if (f.type.startsWith('image/')) nodes.push({ type: 'image', attrs: { attachmentId, alt: f.name.replace(/\.[^.]+$/, '') } })
    else if (f.type.startsWith('audio/')) nodes.push({ type: 'audio', attrs: { attachmentId, name: f.name } })
    else nodes.push({ type: 'file', attrs: { attachmentId, name: f.name, mime: f.type, size: f.size } })
  }
  if (failed) showToast(`Couldn’t add ${failed === 1 ? 'that file' : `${failed} files`}: this device couldn’t save ${failed === 1 ? 'it' : 'them'}. Try again.`)
  if (!nodes.length || editor.isDestroyed) return ids

  const place = at === undefined ? lastPlace(editor) : at === 'cursor' ? { kind: 'text' as const } : null
  const item = typeof at === 'object' ? at.item() : place && 'at' in place ? place.at : null
  const spot = item === null ? null : pictureSpot(editor.state, item)
  if (item !== null && spot !== null) {
    openSection(editor.view, item)
    // into the to-do, without the cursor (or a phone's keyboard); folded, it opens, or they'd be hidden
    editor
      .chain()
      .command(({ tr }) => {
        if (tr.doc.nodeAt(item)?.attrs.folded) tr.setNodeAttribute(item, 'folded', null)
        return true
      })
      .insertContentAt(spot, nodes, { updateSelection: false })
      .run()
    return ids
  }
  const { selection } = editor.state
  const chain = editor.chain().focus()
  const content = [...nodes, { type: 'paragraph' }]
  if (typeof at === 'number') chain.insertContentAt(at, content).run()
  else if (!place) chain.insertContentAt(endOfNote(editor.state), content).scrollIntoView().run()
  // a picture is selected: after it, not in its place
  else if (selection instanceof NodeSelection && selection.node.isBlock) chain.insertContentAt(selection.to, content).run()
  else chain.insertContent(content).run()
  return ids
}

// the nodes themselves, one file each: pictures (imageNode), recordings (audioNode) and other files
// (fileNode); what they share – loading an attachment, tap(), the Copy buttons – is in nodeCommon
export { ImageNode } from './imageNode'
export { AudioNode } from './audioNode'
export { FileNode } from './fileNode'
export { BlockCopyButtons, tap } from './nodeCommon'
