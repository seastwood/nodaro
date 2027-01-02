import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { fieldsFor, newId, type FieldDef, type NoteFieldKind, type FolderData } from '@nodaro/core'
import { FIELD_KINDS, MAX_CHOICES, MAX_FIELDS } from '@nodaro/core/fields'
import { notesWith, saveFields } from '../lib/fieldEdits'
import { editFields, openTable } from '../lib/fields'
import { useFolderAccess } from '../lib/folderLock'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'

/** a choice as it's edited: `was`, its name so far */
type Choice = { id: string; was?: string; name: string }
type Row = Omit<FieldDef, 'choices'> & { choices: Choice[]; isNew?: boolean }
const rowOf = (d: FieldDef, isNew = false): Row => ({ ...d, choices: (d.choices ?? []).map((name) => ({ id: newId(), ...(isNew ? {} : { was: name }), name })), isNew })

/** The folders this one is in, itself first. */
function folderPathUp(folders: FolderData[], id: string | null): FolderData[] {
  const out: FolderData[] = []
  for (let f = folders.find((x) => x.id === id); f && !out.includes(f); f = folders.find((x) => x.id === f!.parentId)) out.push(f)
  return out
}

/** Which fields the notes of a folder have. */
export function FieldsEditor({ folderId }: { folderId: string }) {
  const ws = useWorkspace()
  const access = useFolderAccess()
  const folder = ws.folders.find((f) => f.id === folderId)
  const [rows, setRows] = useState<Row[]>(() => (folder?.fields ?? []).map((d) => rowOf(d)))
  /** the one just added: its name is typed next */
  const [added, setAdded] = useState<string | null>(null)
  if (!folder || access.lockedFolder(folderId)) return null
  const close = () => editFields(null)
  const on = rows.filter((r) => !r.off)
  const off = rows.filter((r) => r.off)
  const inherited = fieldsFor(ws.folders, folder.parentId)
  const above = folderPathUp(ws.folders, folder.parentId).find((f) => f.fields.some((d) => !d.off))
  const others = on.length ? [] : ws.folders.filter((f) => f.id !== folderId && !f.trashedAt && !access.lockedFolder(f.id) && f.fields.some((d) => !d.off))
  const change = (id: string, p: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...p } : r)))
  const add = () => {
    const id = newId()
    setAdded(id)
    setRows((all) => [...all, { id, name: '', kind: 'text', choices: [], isNew: true }])
  }
  const remove = (r: Row) => (notesWith(folderId, r.id).length ? change(r.id, { off: true }) : setRows((all) => all.filter((x) => x.id !== r.id)))
  const move = (r: Row, by: -1 | 1) => {
    const other = on[on.indexOf(r) + by]
    setRows((all) => all.map((x) => (x === r ? other : x === other ? r : x)))
  }
  const unnamed = on.some((r) => !r.name.trim())
  const save = () => {
    if (unnamed) return
    const renamed = new Map(rows.map((r) => [r.id, new Map(r.choices.flatMap((c) => (c.was && c.name.trim() && c.name.trim() !== c.was ? [[c.was, c.name.trim()] as const] : [])))]))
    const had = folder.fields.some((d) => !d.off)
    void saveFields(folderId, rows.map(({ isNew: _, choices, ...r }) => ({ ...r, choices: choices.map((c) => c.name) })), renamed).catch((e: Error) => showToast(e.message))
    close()
    // (the first time: this is where they show)
    if (!had && on.length) openTable(folderId)
  }
  return createPortal(
    <div className="dialog-backdrop" onClick={close}>
      <form className="dialog fields-editor" role="dialog" aria-label={`Fields of ${folder.name}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), close())} onSubmit={(e) => (e.preventDefault(), save())}>
        <header>
          <h2>Fields of “{folder.name}”</h2>
          <button type="button" className="icon" onClick={close} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        <p className="hint">
          Every note in this folder and its subfolders has these under its title, and the folder can be seen as a table.
          {access.lockOwner(folderId) && ' What you fill in is protected like the notes; the names of the fields and choices aren’t encrypted.'}
        </p>
        {inherited.length > 0 && <p className="hint">Its notes also have {inherited.map((d) => `“${d.name}”`).join(', ')}, from a folder it’s in. {above && <button type="button" className="text" onClick={() => editFields(above.id)}>Change those of “{above.name}”</button>}</p>}
        {on.map((r, i) => (
          <fieldset key={r.id} className="fe-field" aria-label={r.name || 'New field'}>
            <div className="fe-row">
              <input value={r.name} maxLength={60} autoFocus={r.id === added} placeholder="Name, like Status or Price" aria-label="Name" onChange={(e) => change(r.id, { name: e.target.value })} />
              {/* (what's filled in is of its kind, so that stays) */}
              <select value={r.kind} disabled={!r.isNew} aria-label="Kind" title={r.isNew ? undefined : 'To change the kind, remove it and add a new one'} onChange={(e) => change(r.id, { kind: e.target.value as NoteFieldKind, ...(e.target.value === 'choice' && !r.choices.length ? { choices: [{ id: newId(), name: '' }] } : {}) })}>
                {FIELD_KINDS.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.label}
                  </option>
                ))}
              </select>
              <button type="button" className="icon" disabled={!i} onClick={() => move(r, -1)} aria-label="Move up">
                <ArrowUp size={16} />
              </button>
              <button type="button" className="icon" disabled={i === on.length - 1} onClick={() => move(r, 1)} aria-label="Move down">
                <ArrowDown size={16} />
              </button>
              <button type="button" className="icon" onClick={() => remove(r)} aria-label={`Remove ${r.name || 'this field'}`}>
                <X size={16} />
              </button>
            </div>
            {r.kind === 'number' && <input className="fe-unit" value={r.unit ?? ''} maxLength={12} placeholder="Unit, like $ or kg (optional)" aria-label="Unit" onChange={(e) => change(r.id, { unit: e.target.value })} />}
            {r.kind === 'choice' && (
              <div className="fe-choices">
                {r.choices.map((c, n) => (
                  <span key={c.id}>
                    <input
                      value={c.name}
                      maxLength={100}
                      placeholder="Choice"
                      aria-label={`Choice ${n + 1}`}
                      autoFocus={c.id === added}
                      onChange={(e) => change(r.id, { choices: r.choices.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)) })}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter' || r.choices.length >= MAX_CHOICES) return
                        // the next one, without leaving the keyboard
                        e.preventDefault()
                        const id = newId()
                        setAdded(id)
                        change(r.id, { choices: [...r.choices.slice(0, n + 1), { id, name: '' }, ...r.choices.slice(n + 1)] })
                      }}
                    />
                    <button type="button" className="icon" onClick={() => change(r.id, { choices: r.choices.filter((x) => x.id !== c.id) })} aria-label={`Remove ${c.name || 'this choice'}`}>
                      <X size={14} />
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  className="text"
                  disabled={r.choices.length >= MAX_CHOICES}
                  onClick={() => {
                    const id = newId()
                    setAdded(id)
                    change(r.id, { choices: [...r.choices, { id, name: '' }] })
                  }}
                >
                  <Plus size={14} /> Choice
                </button>
              </div>
            )}
          </fieldset>
        ))}
        <div className="fe-add">
          <button type="button" onClick={add} disabled={rows.length >= MAX_FIELDS}>
            <Plus size={16} /> Add a field
          </button>
          {others.length > 0 && (
            <select value="" aria-label="Use the fields of another folder" onChange={(e) => setRows([...rows, ...(others.find((f) => f.id === e.target.value)?.fields ?? []).filter((d) => !d.off && !rows.some((r) => r.id === d.id)).map((d) => rowOf(d))])}>
              <option value="">Same as another folder…</option>
              {others.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {off.length > 0 && (
          <p className="hint fe-off">
            Removed, but the notes still have what was filled in:
            {off.map((r) => (
              <button key={r.id} type="button" className="text" onClick={() => change(r.id, { off: false })}>
                Bring back “{r.name}”
              </button>
            ))}
          </p>
        )}
        <div className="row">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={unnamed}>
            Save
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
