import { useState } from 'react'
import { ArrowLeft, ArrowLeftRight, Columns2, GripVertical, PanelTop, Rows2, X } from 'lucide-react'
import { getNotes, readNote } from '@nodaro/core'
import { noteDetails, useNoteDoc, useWorkspace, workspaceDoc } from '../lib/workspace'
import { useFolderAccess } from '../lib/folderLock'
import { setSplit, stackedSplit, useSplit } from '../lib/noteTabs'
import { startPaneDrag } from './PaneDrag'
import { LockedScreen } from './LockedScreen'
import type { NoteEditor } from '../editor/Editor'
import { NoteIcon } from './NoteIcon'
import { NoteOpening } from './NoteOpening'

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
 * A second note next to the open one (iPad / computer; lib/noteTabs): read in one, write in the
 * other. Beside it or under it: drag its bar to an edge of the note area, and the line between the
 * two to resize them. Links followed in it open there, with a way back.
 *
 * Its buttons sit under its toolbar, in the row where the open note shows its path, so both
 * notes' toolbars line up.
 */
export function SideNote({ noteId, Editor, onFollow, onOpenNote, onSwap, onInTab, onClose }: Props) {
  useWorkspace()
  const meta = getNotes(workspaceDoc).get(noteId)
  const note = meta ? readNote(meta) : null
  const access = useFolderAccess()
  const lockedBy = note && access.noteHidden(note) ? access.lockOwner(note.folderId!) : null
  const doc = useNoteDoc(note && !note.trashedAt && !lockedBy ? noteId : null)
  const { place } = useSplit()
  const rows = stackedSplit(place)
  /** the notes it showed before following links in it */
  const [back, setBack] = useState<string[]>([])
  const follow = (id: string) => {
    if (id === noteId) return
    setBack((b) => [...b, noteId].slice(-30))
    onFollow(id)
  }
  const title = note?.title || 'Untitled'
  const bar = (
    <div
      className="side-note-bar"
      title="Drag to an edge to move this note"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        startPaneDrag(e, title, (p) => setSplit({ place: p }))
      }}
    >
      <GripVertical size={14} className="side-note-grip" aria-hidden />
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
        <NoteIcon note={noteDetails(noteId)} size={13} aria-hidden /> <span>{title}</span>
      </span>
      <button
        className="icon"
        aria-label={rows ? 'Put the notes side by side' : 'Put this note under the other'}
        title={rows ? 'Side by side' : 'One above the other'}
        onClick={() => setSplit({ place: rows ? 'right' : 'below' })}
      >
        {rows ? <Columns2 size={16} /> : <Rows2 size={16} />}
      </button>
      <button className="icon" aria-label="Swap the two notes" title="Swap: make this the open note" onClick={onSwap}>
        <ArrowLeftRight size={16} />
      </button>
      <button className="icon" aria-label="Move to a tab" title="Put it in a tab instead" onClick={onInTab}>
        <PanelTop size={16} />
      </button>
      <button className="icon" aria-label="Close the second note" title="Close" onClick={onClose}>
        <X size={16} />
      </button>
    </div>
  )
  return (
    <aside className="side-note editor-col" aria-label={`Also open: ${title}`}>
      {lockedBy ? (
        <>
          {bar}
          <LockedScreen folderId={lockedBy} what="note" />
        </>
      ) : doc?.ready ? (
        <Editor key={noteId} noteId={noteId} doc={doc.doc} folderId={note?.folderId ?? null} onOpenNote={onOpenNote} onFollowLink={follow} header={bar} secondary />
      ) : (
        <>
          {bar}
          <NoteOpening key={noteId} />
        </>
      )}
    </aside>
  )
}
