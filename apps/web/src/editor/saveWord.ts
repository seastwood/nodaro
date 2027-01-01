import type { Editor } from '@tiptap/core'
import type * as Y from 'yjs'
import { firstWords } from '../lib/findText'
import { showToast } from '../lib/toast'
import { saveWord } from '../lib/words'
import { sentenceAround, wordAt } from '../lib/wordText'

/** Save the selected word, or the one the cursor is in, with its sentence (lib/words.ts). */
export function saveWordHere(editor: Editor, noteId: string, doc: Y.Doc) {
  const { $from, $to, empty } = editor.state.selection
  const block = $from.parent
  if (!block.isTextblock || !$from.sameParent($to)) return showToast('Select a word first')
  // (a link or a line break takes one place, as in the note)
  const text = block.textBetween(0, block.content.size, '', ' ')
  const at = empty ? wordAt(text, $from.parentOffset) : { from: $from.parentOffset, to: $to.parentOffset }
  if (!at) return showToast('Select a word first, or put the cursor in it')
  // to find it again: words typed in one go, as a search doesn't look inside a link
  const run = block.childAfter(at.from)
  const typed = run.node?.text
  const find = typed ? firstWords(sentenceAround(typed, at.from - run.offset, Math.min(typed.length, at.to - run.offset)).replace(/^…|…$/g, '')) : ''
  saveWord(doc, noteId, { text: text.slice(at.from, at.to), sentence: sentenceAround(text, at.from, at.to), src: { noteId, ...(find ? { find } : {}) } })
}
