import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ListFilter, SlidersHorizontal, Table2, X } from 'lucide-react'
import { descendantFolderIds, noteArchived, noteReadOnly, type FieldDef, type FieldValue, type NoteData } from '@nodaro/core'
import { compareFields, fieldMatches, fieldText, filterOn, type FieldFilter } from '@nodaro/core/fields'
import { addTitled, saveField } from '../lib/fieldEdits'
import { editFields, openTable, useFields } from '../lib/fields'
import { useFolderAccess } from '../lib/folderLock'
import { isTextBox, topLayer } from '../lib/layers'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'
import { FieldInput } from './FieldInput'

/** the column with the notes' titles */
const TITLE: FieldDef = { id: 'title', name: 'Note', kind: 'text' }
const PAGE = 200
type Sort = { by: string; reverse: boolean } | null
type View = { sort: Sort; filters: Record<string, FieldFilter> }

/** The notes of a folder (and its subfolders) in a table: a row each, a column for each of the folder's fields. */
export function FieldsTable({ folderId, onOpenNote }: { folderId: string; onOpenNote: (noteId: string) => void }) {
  const ws = useWorkspace()
  const access = useFolderAccess()
  const folder = ws.folders.find((f) => f.id === folderId)
  const gone = !folder || Boolean(folder.trashedAt) || access.lockedFolder(folderId)
  useEffect(() => void (gone && openTable(null)), [gone])
  const defs = useFields(folderId)

  // how it's sorted and filtered stays on this device
  const key = `nodaro.table.${folderId}`
  const [view, setView] = useState<View>(() => safeLocalGet<View>(key, { sort: null, filters: {} }))
  const change = (v: Partial<View>) => {
    const next = { ...view, ...v }
    setView(next)
    safeLocalSet(key, next)
  }
  const columns = [TITLE, ...defs]
  const filters = columns.filter((d) => filterOn(view.filters[d.id]))
  const [filtering, setFiltering] = useState(filters.length > 0)
  const [most, setMost] = useState(PAGE)
  const [cell, setCell] = useState<string | null>(null)
  /** changed here, until the note list says so too */
  const [changed, setChanged] = useState<ReadonlyMap<string, FieldValue | undefined>>(new Map())
  const [adding, setAdding] = useState('')

  const valueOf = (n: NoteData, d: FieldDef): FieldValue | undefined => {
    if (d.id === TITLE.id) return n.title || 'Untitled'
    const k = `${n.id}:${d.id}`
    return changed.has(k) ? changed.get(k) : n.fields[d.id]
  }
  const notes = useMemo(() => {
    const inside = descendantFolderIds(ws.folders.filter((f) => !f.trashedAt), folderId)
    const archived = Boolean(access.rules.get(folderId)?.archivedBy)
    return ws.openNotes.filter((n) => n.folderId && inside.has(n.folderId) && !n.trashedAt && !n.template && (archived || !noteArchived(n, access.rules)))
  }, [ws.folders, ws.openNotes, access.rules, folderId])
  const sorted = (() => {
    const by = columns.find((d) => d.id === view.sort?.by) ?? TITLE
    const reverse = Boolean(view.sort?.reverse)
    return notes
      .filter((n) => filters.every((d) => fieldMatches(d, valueOf(n, d), view.filters[d.id])))
      .sort((a, b) => compareFields(by, valueOf(a, by), valueOf(b, by), reverse) || compareFields(TITLE, valueOf(a, TITLE), valueOf(b, TITLE)))
  })()
  // while something is being typed its row stays where it is
  const order = useRef<string[]>([])
  if (!cell) order.current = sorted.map((n) => n.id)
  const rows = cell ? order.current.flatMap((id) => notes.find((n) => n.id === id) ?? []) : sorted

  const cellRef = useRef(cell)
  cellRef.current = cell
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !topLayer()?.matches('.fields-table')) return
      e.stopPropagation()
      const at = document.activeElement
      if (cellRef.current) setCell(null)
      else if (isTextBox(at)) (at as HTMLElement).blur()
      else openTable(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  if (gone) return null

  const open = (id: string) => (openTable(null), onOpenNote(id))
  const put = async (n: NoteData, d: FieldDef, v: FieldValue | null) => {
    const k = `${n.id}:${d.id}`
    const mark = v ?? undefined
    setChanged((m) => new Map(m).set(k, mark))
    const done = () => setChanged((m) => (m.get(k) === mark ? new Map([...m].filter(([x]) => x !== k)) : m))
    const ok = await saveField(n.id, d, v).catch((e: Error) => (showToast(`Couldn’t change that: ${e.message}`), false))
    // (the note list is brought up to date a moment after the note)
    if (ok) setTimeout(done, 3000)
    else done()
  }
  const sortBy = (d: FieldDef) => change({ sort: view.sort?.by !== d.id ? { by: d.id, reverse: false } : view.sort.reverse ? null : { by: d.id, reverse: true } })
  const filter = (d: FieldDef, f: FieldFilter) => change({ filters: { ...view.filters, [d.id]: f } })
  const add = async () => {
    const title = adding.trim()
    if (!title) return
    setAdding('')
    await addTitled(folderId, title).catch((e: Error) => (setAdding(title), showToast(e.message)))
  }
  return (
    <div className="board fields-table" role="dialog" aria-modal="true" aria-label={`Table of ${folder.name}`}>
      <header className="board-head">
        <Table2 size={20} aria-hidden />
        <h2>{folder.name}</h2>
        <button className={`icon${filtering ? ' on' : ''}`} onClick={() => setFiltering(!filtering)} aria-pressed={filtering} aria-label="Filter" title="Filter">
          <ListFilter size={19} />
        </button>
        <button className="icon" onClick={() => editFields(folderId)} aria-label="Choose fields" title="Choose the fields of these notes">
          <SlidersHorizontal size={19} />
        </button>
        <button ref={close} className="icon" onClick={() => openTable(null)} aria-label="Close" title="Close (Esc)">
          <X size={22} />
        </button>
      </header>
      <p className="board-hint" role="status">
        {filters.length ? `${sorted.length} of ${notes.length} notes ` : `${notes.length} note${notes.length === 1 ? '' : 's'}`}
        {filters.length > 0 && (
          <button className="text" onClick={() => change({ filters: {} })}>
            Show all
          </button>
        )}
      </p>
      <div className="ft-scroll" data-scroll-x>
        <table>
          <thead>
            <tr>
              {columns.map((d) => {
                const on = view.sort?.by === d.id
                return (
                  <th key={d.id} scope="col" aria-sort={on ? (view.sort!.reverse ? 'descending' : 'ascending') : undefined}>
                    <button onClick={() => sortBy(d)} title={`Sort by ${d.name}`}>
                      <span>{d.name}</span>
                      {on && (view.sort!.reverse ? <ArrowDown size={14} aria-hidden /> : <ArrowUp size={14} aria-hidden />)}
                    </button>
                  </th>
                )
              })}
            </tr>
            {filtering && (
              <tr className="ft-filters">
                {columns.map((d) => (
                  <th key={d.id}>
                    <FilterInput def={d} filter={view.filters[d.id] ?? {}} onChange={(f) => filter(d, f)} />
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {rows.slice(0, most).map((n) => {
              const readOnly = noteReadOnly(n, access.rules).readOnly
              return (
                <tr key={n.id}>
                  <th scope="row">
                    <button onClick={() => open(n.id)} title="Open the note">
                      {n.title || 'Untitled'}
                    </button>
                  </th>
                  {defs.map((d) => {
                    const at = `${n.id}:${d.id}`
                    const value = valueOf(n, d)
                    const label = `${d.name} of ${n.title || 'Untitled'}`
                    const typed = d.kind !== 'check' && d.kind !== 'rating' && d.kind !== 'link'
                    return (
                      <td key={d.id} className={`ft-${d.kind}`}>
                        {typed && !readOnly && cell !== at ? (
                          <button className="ft-value" aria-label={`${label}: ${fieldText(d, value) || 'empty'}`} onClick={() => setCell(at)}>
                            {fieldText(d, value)}
                          </button>
                        ) : (
                          <span onBlur={() => typed && setCell((c) => (c === at ? null : c))}>
                            <FieldInput def={d} value={value} noteId={n.id} label={label} autoFocus={typed} readOnly={readOnly} onOpenNote={open} onChange={(v) => void put(n, d, v)} />
                          </span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
        {!rows.length && <p className="ft-empty">{notes.length ? 'No notes match.' : 'No notes here yet. Add the first one below.'}</p>}
        {rows.length > most && (
          <button className="tl-tool ft-more" onClick={() => setMost(most + PAGE)}>
            Show more ({rows.length - most} left)
          </button>
        )}
      </div>
      {!access.rules.get(folderId)?.readOnlyBy && (
        <form className="ft-add" onSubmit={(e) => (e.preventDefault(), void add())}>
          <input value={adding} maxLength={200} placeholder="Add a note: type its title" aria-label="Title of a new note" onChange={(e) => setAdding(e.target.value)} />
          <button type="submit" className="primary" disabled={!adding.trim()}>
            Add
          </button>
        </form>
      )}
    </div>
  )
}

function FilterInput({ def, filter: f, onChange }: { def: FieldDef; filter: FieldFilter; onChange: (f: FieldFilter) => void }) {
  if (def.kind === 'choice' || def.kind === 'check')
    return (
      <select aria-label={`Show only: ${def.name}`} value={f.is === undefined ? 'any' : `=${f.is}`} onChange={(e) => onChange(e.target.value === 'any' ? {} : { is: e.target.value.slice(1) })}>
        <option value="any">Any</option>
        {def.kind === 'check' ? (
          <>
            <option value="=yes">Yes</option>
            <option value="=no">No</option>
          </>
        ) : (
          <>
            {(def.choices ?? []).map((c) => (
              <option key={c} value={`=${c}`}>
                {c}
              </option>
            ))}
            <option value="=">None</option>
          </>
        )}
      </select>
    )
  if (def.kind === 'text' || def.kind === 'link') return <input type="search" value={f.has ?? ''} placeholder="Has…" aria-label={`Show only: ${def.name} has`} onChange={(e) => onChange({ has: e.target.value })} />
  const type = def.kind === 'date' ? 'date' : 'text'
  return (
    <span className="ft-range">
      <input type={type} inputMode={type === 'text' ? 'decimal' : undefined} value={f.from ?? ''} placeholder="From" aria-label={`${def.name} from`} onChange={(e) => onChange({ ...f, from: e.target.value })} />
      <input type={type} inputMode={type === 'text' ? 'decimal' : undefined} value={f.to ?? ''} placeholder="To" aria-label={`${def.name} to`} onChange={(e) => onChange({ ...f, to: e.target.value })} />
    </span>
  )
}
