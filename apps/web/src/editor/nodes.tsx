import { type Editor } from '@tiptap/core'
import { addAttachment, fitsUpload } from '../lib/attachments'
import { asBookFile } from '../lib/bookFile'

/** Store files locally (synced later) and insert the right node for each. */
/** Put files in the note (pictures, recordings, other files); returns their attachment ids. */
export async function insertFiles(editor: Editor, files: File[], pos?: number): Promise<string[]> {
  const nodes = []
  const ids: string[] = []
  for (const given of fitsUpload(files)) {
    const f = asBookFile(given)
    const attachmentId = await addAttachment(f, f.name)
    ids.push(attachmentId)
    if (f.type.startsWith('image/')) nodes.push({ type: 'image', attrs: { attachmentId, alt: f.name.replace(/\.[^.]+$/, '') } })
    else if (f.type.startsWith('audio/')) nodes.push({ type: 'audio', attrs: { attachmentId, name: f.name } })
    else nodes.push({ type: 'file', attrs: { attachmentId, name: f.name, mime: f.type, size: f.size } })
  }
  if (!nodes.length) return ids
  const chain = editor.chain().focus()
  if (pos !== undefined) chain.insertContentAt(pos, [...nodes, { type: 'paragraph' }]).run()
  else chain.insertContent([...nodes, { type: 'paragraph' }]).run()
  return ids
}

// the nodes themselves, one file each: pictures (imageNode), recordings (audioNode) and other files
// (fileNode); what they share – loading an attachment, tap(), the Copy buttons – is in nodeCommon
export { ImageNode } from './imageNode'
export { AudioNode } from './audioNode'
export { FileNode } from './fileNode'
export { BlockCopyButtons, tap } from './nodeCommon'
