import { Archive, ArchiveRestore } from 'lucide-react'
import { folderArchived, folderRules } from '@nodaro/core'
import { archiveFolder, archiveNotes, askWhereTo, takeOutFolder, takeOutNotes } from '../lib/noteActions'
import { useWorkspace } from '../lib/workspace'

/**
 * In a note's or folder's ⋯ menu: into the archive (core/archive.ts), or out of it. One that's there because
 * the folder it's in was archived can't come out by itself: you choose where it goes.
 */
export function ArchiveNoteItem({ noteId, onDone }: { noteId: string; onDone: () => void }) {
  const ws = useWorkspace()
  const n = ws.archivedNotes.find((x) => x.id === noteId)
  if (!n)
    return (
      <button onClick={() => (onDone(), archiveNotes([noteId]))} title="Keep it, out of your lists, search, tasks and reminders. It’s under Archive, below your folders">
        <Archive size={16} /> Archive
      </button>
    )
  return <TakeOut inFolder={folderArchived(n.folderId, folderRules(ws.folders))} onOut={() => takeOutNotes([noteId])} onMove={() => askWhereTo({ kind: 'note', id: noteId })} onDone={onDone} />
}

export function ArchiveFolderItem({ folderId, onDone }: { folderId: string; onDone: () => void }) {
  const ws = useWorkspace()
  const f = ws.folders.find((x) => x.id === folderId)
  if (!f) return null
  if (!ws.archivedFolderIds.has(folderId))
    return (
      <button onClick={() => (onDone(), archiveFolder(folderId))} title="Keep it with everything in it, out of your lists, search, tasks and reminders. It’s under Archive, below your folders">
        <Archive size={14} /> {f.kind === 'binder' ? 'Archive binder' : 'Archive folder'}
      </button>
    )
  return <TakeOut inFolder={Boolean(f.parentId && ws.archivedFolderIds.has(f.parentId))} onOut={() => takeOutFolder(folderId)} onMove={() => askWhereTo({ kind: 'folder', id: folderId })} onDone={onDone} />
}

function TakeOut({ inFolder, onOut, onMove, onDone }: { inFolder: boolean; onOut: () => void; onMove: () => void; onDone: () => void }) {
  return (
    <button onClick={() => (onDone(), inFolder ? onMove() : onOut())} title={inFolder ? 'The folder it’s in is in the archive: choose a folder to move it to' : 'Back where it was'}>
      <ArchiveRestore size={16} /> {inFolder ? 'Take out of the archive…' : 'Take out of the archive'}
    </button>
  )
}
