import { inWords, openCount, progress, useNoteCount } from '../lib/wordCount'

/** How far along: a thin line that fills up. */
export function GoalLine({ words, goal }: { words: number; goal: number | null }) {
  if (!goal) return null
  return (
    <i className={`goal-line${words >= goal ? ' reached' : ''}`} aria-hidden>
      <b style={{ width: `${Math.min(100, (words / goal) * 100)}%` }} />
    </i>
  )
}

/** The words of the open note, and of the book it's part of: a line under the note (over it on a phone). Tap one for its goal. */
export function WordCount({ noteId, folderId }: { noteId: string; folderId: string | null }) {
  const c = useNoteCount(noteId, folderId)
  if (!c) return null
  const f = c.folder
  return (
    <div className="word-count" role="group" aria-label="Word count">
      <button onClick={() => openCount({ kind: 'note', id: noteId })} title={c.own ? 'This note’s words. Tap to change its goal' : 'This note’s words. Tap to set a goal for it'}>
        {progress(c.words, c.goal)}
        <GoalLine words={c.words} goal={c.goal} />
      </button>
      {f && (
        <button className="word-count-all" onClick={() => openCount({ kind: 'folder', id: f.folder.id })} title={`All of “${f.folder.name}”: ${inWords(f.words)}${f.counting ? ' so far, still counting' : ''}${f.closed ? ', without its locked parts' : ''}. Tap to change its goal`}>
          <span>{f.folder.name}</span> {progress(f.words, f.goal)}
          {f.counting && '…'}
          <GoalLine words={f.words} goal={f.goal} />
        </button>
      )}
    </div>
  )
}
