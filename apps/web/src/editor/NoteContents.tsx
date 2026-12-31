import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useEditorState, type Editor } from '@tiptap/react'
import { Link2, X } from 'lucide-react'
import { getNotes, readNote } from '@nodaro/core'
import { copyHeadingLink } from '../lib/copyNoteLink'
import { showToast } from '../lib/toast'
import { getWorkspace, workspaceDoc } from '../lib/workspace'
import { goToHeading, headingHere, headingsIn, type NoteHeading } from './headings'

/** The note's headings (⋯ › Contents…, or ⌘K): tap one to go there, or copy a link to it. */
export function NoteContents({ editor, noteId, onClose }: { editor: Editor; noteId: string; onClose: () => void }) {
  // (as text: only a changed heading draws the list again)
  const list = useEditorState({ editor, selector: ({ editor: e }) => JSON.stringify(headingsIn(e.state.doc)) })
  const headings = JSON.parse(list) as NoteHeading[]
  const [here] = useState(() => headingHere(editor, headings))
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const at = box.current?.querySelector<HTMLElement>('[aria-current]') ?? box.current?.querySelector<HTMLElement>('li button, header button')
    at?.focus({ preventScroll: true })
    at?.scrollIntoView({ block: 'nearest' })
  }, [])
  // a password-protected folder: its words aren't put in a link, which can end up in a note anyone can read
  const guarded = getWorkspace().lockedNoteIds.has(noteId)
  const copy = async (h: NoteHeading) => {
    const meta = getNotes(workspaceDoc).get(noteId)
    try {
      await copyHeadingLink(noteId, (meta && readNote(meta).title) || 'Note', h.text, h.find)
      showToast('Link to this heading copied: paste it into a note, or anywhere for its web address')
    } catch {
      showToast('Couldn’t copy the link')
    }
  }
  return createPortal(
    <div className="dialog-backdrop" onClick={(e) => (e.stopPropagation(), onClose())} onPointerDown={(e) => e.stopPropagation()}>
      <div
        ref={box}
        className="dialog note-contents"
        role="dialog"
        aria-modal="true"
        aria-label="Contents"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.stopPropagation()
          onClose()
        }}
      >
        <header>
          <h2>Contents</h2>
          <button className="icon" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        {headings.length ? (
          <ul>
            {headings.map((h, i) => (
              <li key={i}>
                <button
                  className="note-contents-go"
                  style={{ paddingLeft: 12 + h.depth * 18 }}
                  aria-current={i === here ? 'location' : undefined}
                  onClick={() => (onClose(), goToHeading(editor, h.pos))}
                >
                  {h.text}
                </button>
                {!guarded && h.find && (
                  <button className="icon" onClick={() => void copy(h)} aria-label={`Copy link to “${h.text}”`} title="Copy link to this heading">
                    <Link2 size={16} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">No headings in this note yet. Give a line the style Title, Heading or Subheading, and it’s listed here.</p>
        )}
      </div>
    </div>,
    document.body,
  )
}
