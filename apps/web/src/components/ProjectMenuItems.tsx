import { ChartGantt, SquareKanban, Workflow } from 'lucide-react'
import type { FolderData } from '@nodaro/core'
import { openBoard, setProject, setTimeline, useHasTimeline, useProjectOf } from '../lib/board'
import { useFolderAccess } from '../lib/folderLock'
import { isSyncConfigured } from '../lib/settings'

/** In a folder's (or binder's) ⋯ menu: its board and flow (and timeline), when it's in a project, and the switches that make it one and give it a timeline. */
export function ProjectMenuItems({ folder: f, onDone }: { folder: FolderData; onDone: () => void }) {
  const project = useProjectOf(f.id)
  const timeline = useHasTimeline(f.id)
  const inherited = useHasTimeline(f.parentId)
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
      {project && (
        <button onClick={() => (onDone(), openBoard({ folderId: f.id }, 'flow'))} title="What waits for what among the to-dos in this folder’s notes (and its subfolders’), and what to do first">
          <Workflow size={14} /> Flow…
        </button>
      )}
      {timeline && (
        <button onClick={() => (onDone(), openBoard({ folderId: f.id }, 'timeline'))} title="The to-dos in this folder’s notes (and its subfolders’) as bars from their start to their due date">
          <ChartGantt size={14} /> Timeline…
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
      {/* (one in a project that has it has it too) */}
      {on && !inherited && (
        <button
          className={timeline ? 'checked' : ''}
          title="Start dates, and what comes after what, on a timeline (Gantt chart) – for this project and its subfolders only"
          onClick={() => {
            onDone()
            setTimeline(f.id, !timeline)
            if (!timeline) openBoard({ folderId: f.id }, 'timeline')
          }}
        >
          Use a timeline
        </button>
      )}
    </>
  )
}
