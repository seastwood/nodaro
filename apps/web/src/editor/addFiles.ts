import type { Editor } from '@tiptap/core'
import { fitsUpload } from '../lib/attachments'
import { showToast } from '../lib/toast'
import { draftOf, keepDraft } from './aiPills'
import { mediaIn } from './aiShared'
import { itemByAiId, lastPlace, posOf } from './lastPlace'
import { insertFiles } from './nodes'

const isMedia = (f: File) => /^(image|video)\//.test(f.type)

/** Pictures into the message box of an AI's to-do, beside what's typed there. */
function toBox(aiId: string, files: File[]) {
  const fits = fitsUpload(files)
  const { text, files: waiting } = draftOf(aiId)
  if (fits.length) keepDraft(aiId, text, [...waiting, ...fits])
  return fits.length > 0
}

/**
 * Files for the to-do at `at`: in the to-do itself, or – pictures for one an AI has already picked up – in its
 * message box: the AI has read the to-do by then, and is only shown what's sent.
 */
export async function addToItem(editor: Editor, at: number, files: File[]): Promise<(string | null)[]> {
  const item = editor.state.doc.nodeAt(at)
  if (!item || !editor.isEditable) return []
  const { aiId, aiStatus } = item.attrs
  const media = aiId && aiStatus && aiStatus !== 'ready' ? mediaIn(files) : []
  if (media.length && toBox(aiId, media)) showToast('Added to the message box under the to-do: send it when you’re ready')
  const rest = files.filter((f) => !media.length || !isMedia(f))
  // (where it is once they're saved: the note may have changed meanwhile)
  const now = () => (aiId ? itemByAiId(editor.state.doc, aiId) : posOf(editor.state.doc, item))
  return rest.length ? insertFiles(editor, rest, { item: now }) : []
}

/** Files picked from the toolbar: into the message box you were writing in, else the to-do you tapped, else at the cursor. Returns the ids of those put in the note (insertFiles). */
export async function addFiles(editor: Editor, files: File[]): Promise<(string | null)[]> {
  const place = lastPlace(editor)
  if (place?.kind === 'item') return addToItem(editor, place.at, files)
  if (place?.kind === 'box') {
    const media = mediaIn(files)
    const aiId = editor.state.doc.nodeAt(place.at)?.attrs.aiId as string
    if (media.length) toBox(aiId, media)
    files = files.filter((f) => !isMedia(f))
  }
  return files.length ? insertFiles(editor, files) : []
}

/** Pick photos or videos for a to-do (its ⋯ menu). Call it straight from the tap: iOS only opens the picker then. */
export function pickForItem(editor: Editor, at: number) {
  const item = editor.state.doc.nodeAt(at)
  if (!item) return
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.accept = 'image/*,video/*'
  picker.multiple = true
  picker.hidden = true
  const done = () => picker.remove()
  picker.addEventListener('cancel', done)
  picker.addEventListener('change', () => {
    const files = Array.from(picker.files ?? [])
    done()
    if (!files.length || editor.isDestroyed) return
    const aiId = item.attrs.aiId as string | null
    const now = aiId ? itemByAiId(editor.state.doc, aiId) : posOf(editor.state.doc, item)
    if (now === null) return showToast('That to-do has changed or gone: try again')
    void addToItem(editor, now, files)
  })
  // (in the page: some versions of Safari drop a picker that isn't)
  document.body.append(picker)
  picker.click()
}
