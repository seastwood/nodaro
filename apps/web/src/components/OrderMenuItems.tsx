import { ArrowDown, ArrowUp, BookOpenText } from 'lucide-react'
import { stepInOrder, type FolderData } from '@nodaro/core'
import { useFolderAccess } from '../lib/folderLock'
import { openReading, switchOrdered, useOrderedBy } from '../lib/readOrder'
import { workspaceDoc } from '../lib/workspace'

/** In a folder's (or binder's) ⋯ menu: read it as one page, when it's read in order, and the switch for that. */
export function OrderMenuItems({ folder: f, onDone }: { folder: FolderData; onDone: () => void }) {
  const root = useOrderedBy(f.id)
  const access = useFolderAccess()
  if (access.lockedFolder(f.id)) return null
  // (part of a bigger one: the switch is on that folder)
  const part = root && root.id !== f.id
  return (
    <>
      {root && (
        <button onClick={() => (onDone(), openReading(f.id))} title="Its notes one after the other, on one page">
          <BookOpenText size={14} /> Read as one page
        </button>
      )}
      {!part && (
        <button
          className={root ? 'checked' : ''}
          title="For a book, a song, a course or a script in parts: its notes are numbered, dragged into order, and read or exported as one"
          onClick={() => (onDone(), switchOrdered(f.id, !root))}
        >
          Read in order
        </button>
      )}
    </>
  )
}

/** Move up / Move down, for a note or a part in a folder that's read in order. */
export function StepItems({ kind, id, onDone }: { kind: 'notes' | 'folders'; id: string; onDone: () => void }) {
  const step = (by: -1 | 1) => () => (onDone(), stepInOrder(workspaceDoc, kind, id, by))
  return (
    <>
      <button onClick={step(-1)}>
        <ArrowUp size={16} /> Move up
      </button>
      <button onClick={step(1)}>
        <ArrowDown size={16} /> Move down
      </button>
    </>
  )
}
