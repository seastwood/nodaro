import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { BOARD_COLUMNS, MAX_COLUMNS, newId, projectColumns, updateFolder, type FolderData } from '@nodaro/core'
import { workspaceDoc } from '../lib/workspace'

const HINTS: Record<string, string> = {
  todo: 'New to-dos start here',
  doing: 'Also where AI’s to-dos are while it works on them',
  waiting: 'Also where AI’s to-dos are when it needs you',
  done: 'Marks the to-do done in its note',
}

/** A project's columns: rename them, add your own between the first and the last, and put those in order. */
export function BoardColumnsEditor({ project, onClose }: { project: FolderData; onClose: () => void }) {
  const [cols, setCols] = useState(() => projectColumns(project.project))
  const [added, setAdded] = useState<string | null>(null)
  const swap = (i: number, j: number) => setCols((c) => c.map((x, k) => (k === i ? c[j] : k === j ? c[i] : x)))
  const add = () => {
    const id = newId()
    setAdded(id)
    setCols((c) => [...c.slice(0, -1), { id, name: '' }, c[c.length - 1]])
  }
  const save = () => {
    // (one of yours left without a name isn't kept)
    const columns = cols.map((c) => ({ id: c.id, name: c.name.trim() })).filter((c) => c.name || (BOARD_COLUMNS as readonly string[]).includes(c.id))
    updateFolder(workspaceDoc, project.id, { project: { ...project.project, columns } })
    onClose()
  }
  return (
    <form className="board-edit" aria-label={`Columns of ${project.name}`} onSubmit={(e) => (e.preventDefault(), save())}>
      <p>Columns for “{project.name}” only. If you remove one, its cards go to “{cols.find((c) => c.id === 'doing')?.name || 'Doing'}”.</p>
      {cols.map((c, i) => {
        const fixed = c.id === 'todo' || c.id === 'done'
        return (
          <div key={c.id} className="board-edit-row">
            <input
              value={c.name}
              maxLength={40}
              autoFocus={c.id === added}
              placeholder={projectColumns(null).find((d) => d.id === c.id)?.name ?? 'Name'}
              title={HINTS[c.id]}
              aria-label={`Column ${i + 1}`}
              onChange={(e) => setCols((all) => all.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)))}
            />
            <button type="button" className="icon" disabled={fixed || i <= 1} onClick={() => swap(i, i - 1)} aria-label="Move earlier">
              <ArrowUp size={16} />
            </button>
            <button type="button" className="icon" disabled={fixed || i >= cols.length - 2} onClick={() => swap(i, i + 1)} aria-label="Move later">
              <ArrowDown size={16} />
            </button>
            <button type="button" className="icon" disabled={c.id in HINTS} onClick={() => setCols((all) => all.filter((x) => x.id !== c.id))} aria-label="Remove column" title={c.id in HINTS ? 'Every board needs this one, but you can rename it' : 'Remove'}>
              <X size={16} />
            </button>
          </div>
        )
      })}
      <div className="board-edit-foot">
        <button type="button" onClick={add} disabled={cols.length >= MAX_COLUMNS}>
          <Plus size={14} /> Add a column
        </button>
        <button type="submit" className="save">
          Save
        </button>
      </div>
    </form>
  )
}
