import { SquareKanban } from 'lucide-react'
import type { FolderData } from '@nodaro/core'
import { openBoard, setProject, useProjectOf } from '../lib/board'
import { useFolderAccess } from '../lib/folderLock'
import { isSyncConfigured } from '../lib/settings'

/** In a folder's (or binder's) ⋯ menu: its board, when it's in a project, and the switch that makes it one. */
export function ProjectMenuItems({ folder: f, onDone }: { folder: FolderData; onDone: () => void }) {
  const project = useProjectOf(f.id)
  const access = useFolderAccess()
  if (!isSyncConfigured() || access.lockedFolder(f.id)) return null
  const on = project?.id === f.id
  return (
    <>
      {project && (
        <button onClick={() => (onDone(), openBoard({ folderId: f.id }))} title="The to-dos in this folder’s notes (and its subfolders’) as cards in the project’s columns">
          <SquareKanban size={14} /> Board…
        </button>
      )}
      <button
        className={on ? 'checked' : ''}
        title="A project has a board of its to-dos, with columns of its own. Its subfolders and notes belong to it"
        onClick={() => {
          onDone()
          setProject(f.id, !on)
          if (!on) openBoard({ folderId: f.id })
        }}
      >
        Use as a project
      </button>
    </>
  )
}
