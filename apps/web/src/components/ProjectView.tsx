import { board, useHasTimeline, type BoardTarget } from '../lib/board'
import { useStore } from '../lib/store'
import { useWorkspace } from '../lib/workspace'
import { Board } from './Board'
import { Timeline } from './Timeline'

/** A project's to-dos, over the app: its board, or its timeline when it has one. */
export function ProjectView({ target, onOpenNote }: { target: BoardTarget; onOpenNote: (noteId: string, find?: string) => void }) {
  const ws = useWorkspace()
  const view = useStore(board, (s) => s.view)
  const timeline = useHasTimeline('noteId' in target ? ws.allNotes.find((n) => n.id === target.noteId)?.folderId : target.folderId)
  return view === 'timeline' && timeline ? <Timeline target={target} onOpenNote={onOpenNote} /> : <Board target={target} onOpenNote={onOpenNote} />
}
