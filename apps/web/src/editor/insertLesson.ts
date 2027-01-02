import type { Editor } from '@tiptap/core'
import { showToast } from '../lib/toast'

/** Choose a lesson or game and put it in the note (lessonPicker.tsx, loaded when it's asked for). */
export function insertLesson(editor: Editor) {
  void import('./lessonPicker').then(
    (m) => m.pickLesson(editor),
    () => showToast('Couldn’t open this. Try again when you’re online.'),
  )
}
