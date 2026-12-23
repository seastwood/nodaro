import { useState } from 'react'
import { ArrowLeft, ArrowLeftRight, PanelTop, X } from 'lucide-react'
import { getNotes, readNote } from '@nodaro/core'
import { useNoteDoc, useWorkspace, workspaceDoc } from '../lib/workspace'
import { useFolderAccess } from '../lib/folderLock'
import { LockedScreen } from './LockedScreen'
import type { NoteEditor } from '../editor/Editor'

interface Props {
  noteId: string
  Editor: typeof NoteEditor
  /** a link in it was followed: it shows there (the open note stays put) */
  onFollow: (id: string) => void
  /** open a note as the open note (a compiled copy…) */
  onOpenNote: (id: string) => void
  /** make it the open note, and the open one go beside */
  onSwap: () => void
  /** back into a tab of its own */
  onInTab: () => void
  onClose: () => void
}

/**
 * A second note beside the open one (iPad / computer; lib/noteTabs): read in one, write in the other.
 * Links followed in it open there, with a way back.
 */
export function SideNote({ noteId, Editor, onFollow, onOpenNote, onSwap, onInTab, onClose }: Props) {
  useWorkspace()
  const meta = getNotes(workspaceDoc).get(noteId)
  const note = meta ? readNote(meta) : null
  const access = useFolderAccess()
  const lockedBy = note && access.noteHidden(note) ? access.lockOwner(note.folderId!) : null
  const doc = useNoteDoc(note && !note.trashedAt && !lockedBy ? noteId : null)
  /** the notes it showed before following links in it */
  const [back, setBack] = useState<string[]>([])
  const follow = (id: string) => {
    if (id === noteId) return
    setBack((b) => [...b, noteId].slice(-30))
    onFollow(id)
  }
  const title = note?.title || 'Untitled'
  return (
    <aside className="side-note" aria-label={`Beside: ${title}`}>
      <div className="side-note-bar">
        {back.length > 0 && (
          <button
            className="icon"
            aria-label="Back"
            title="Back to the note before"
            onClick={() => {
              const to = back.at(-1)!
              setBack((b) => b.slice(0, -1))
              onFollow(to)
            }}
          >
            <ArrowLeft size={16} />
          </button>
        )}
        <span className="side-note-title" title={title}>
          {title}
        </span>
        <button className="icon" aria-label="Swap the two notes" title="Swap: make this the open note" onClick={onSwap}>
          <ArrowLeftRight size={16} />
        </button>
        <button className="icon" aria-label="Move to a tab" title="Put it in a tab instead" onClick={onInTab}>
          <PanelTop size={16} />
        </button>
        <button className="icon" aria-label="Close the note beside" title="Close" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="side-note-body editor-col">
        {lockedBy ? (
          <LockedScreen folderId={lockedBy} what="note" />
        ) : doc?.ready ? (
          <Editor key={noteId} noteId={noteId} doc={doc.doc} folderId={note?.folderId ?? null} onOpenNote={onOpenNote} onFollowLink={follow} secondary />
        ) : (
          <div className="editor-loading" />
        )}
      </div>
    </aside>
  )
}
