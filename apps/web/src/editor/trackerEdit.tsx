// Trackers (tracker.tsx): its menu, what it's for, and its fields.
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Copy, NotebookPen, Pencil, Plus, Scissors, Trash2, X } from 'lucide-react'
import { FIELD_CHOICES, MAX_DESCRIPTION, newId, updateTracker, type FieldKind, type TrackerData, type TrackerField } from '@nodaro/core'
import { workspaceDoc } from '../lib/workspace'
import { tap } from './nodes'
import { type NoteTools } from './trackerState'

// --- menu and fields -----------------------------------------------------------------

export function Menu({ t, noteTools, editFields, editAbout, close }: { t: TrackerData; noteTools: NoteTools | null; editFields: () => void; editAbout: () => void; close: () => void }) {
  const run = (f: () => void) => () => (f(), close())
  return (
    <div className="tk-menu">
      <button {...tap(editFields)}>
        <Pencil size={14} /> Fields
      </button>
      <button title="What it's for: the goal (3 sets of 8–10 reps), how to do it…" {...tap(editAbout)}>
        <NotebookPen size={14} /> {t.description.trim() ? 'Goal / notes' : 'Add goal / notes'}
      </button>
      {noteTools && (
        <>
          <button title="Move up in the note" {...tap(noteTools.up)}>
            <ArrowUp size={14} /> Up
          </button>
          <button title="Move down in the note" {...tap(noteTools.down)}>
            <ArrowDown size={14} /> Down
          </button>
          {noteTools.copy && (
            <button title="Paste it in another note: the same tracker shows there too" {...tap(run(noteTools.copy))}>
              <Copy size={14} /> Copy
            </button>
          )}
          {noteTools.cut && (
            <button title="To move it to another note" {...tap(run(noteTools.cut))}>
              <Scissors size={14} /> Cut
            </button>
          )}
          <button title="Take it out of this note (its history is kept)" {...tap(noteTools.remove)}>
            <X size={14} /> Remove from note
          </button>
        </>
      )}
      <button
        className="tk-danger"
        title="Delete the tracker and its history from every note"
        {...tap(() => {
          if (!window.confirm(`Delete the tracker “${t.name || 'Untitled'}” and its history? It disappears from every note it's in (you can restore it from any of them).`)) return
          updateTracker(workspaceDoc, t.id, { trashedAt: Date.now() })
        })}
      >
        <Trash2 size={14} /> Delete tracker
      </button>
    </div>
  )
}

const KINDS: [FieldKind, string][] = [
  ['number', 'Number'],
  ['time', 'Time'],
  ['check', '✓'],
  ['text', 'Text'],
]

export function Fields({ t, done }: { t: TrackerData; done: () => void }) {
  const save = (fields: TrackerField[]) => updateTracker(workspaceDoc, t.id, { fields })
  const change = (id: string, patch: Partial<TrackerField>) => save(t.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)))
  const have = new Set(t.fields.map((f) => f.name.toLowerCase()))
  return (
    <div className="tk-fields">
      <p className="tk-muted">What each set records. Removing a field hides it; what was logged in it is kept.</p>
      {t.fields.map((f) => (
        <div key={f.id} className="tk-field">
          <FieldText value={f.name} placeholder="Name" label="Field name" onSave={(name) => change(f.id, { name })} />
          <FieldText value={f.unit ?? ''} placeholder="Unit" label="Unit" small onSave={(unit) => change(f.id, { unit: unit || undefined })} />
          <select value={f.kind} aria-label="Kind" onChange={(e) => change(f.id, { kind: e.target.value as FieldKind })}>
            {KINDS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          <button className="tk-icon" aria-label={`Remove ${f.name}`} title="Remove field" {...tap(() => save(t.fields.filter((x) => x.id !== f.id)))}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      {t.fields.length < 8 && (
        <div className="tk-chips">
          {FIELD_CHOICES.filter((c) => !have.has(c.name.toLowerCase())).map((c) => (
            <button key={c.name} className="tk-add" {...tap(() => save([...t.fields, { ...c, id: newId() }]))}>
              <Plus size={13} /> {c.name}
            </button>
          ))}
          <button className="tk-add" {...tap(() => save([...t.fields, { id: newId(), name: '', kind: 'number' }]))}>
            <Plus size={13} /> Other
          </button>
        </div>
      )}
      {t.fields.length > 0 && (
        <div className="tk-tools">
          <button className="tk-primary" {...tap(done)}>
            <Check size={14} /> Done
          </button>
        </div>
      )}
    </div>
  )
}

function FieldText({ value, placeholder, label, small, onSave }: { value: string; placeholder: string; label: string; small?: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return <input className={small ? 'tk-unit' : ''} value={v} placeholder={placeholder} aria-label={label} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== value && onSave(v.trim())} />
}

/** What the tracker is for: the goal ("3 sets of 8–10 reps"), how to do it… Shown under its name. */
export function About({ t, start, done }: { t: TrackerData; start: boolean; done: () => void }) {
  const [v, setV] = useState(t.description)
  const [editing, setEditing] = useState(start)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => setV(t.description), [t.description])
  useEffect(() => {
    if (start) setEditing(true)
  }, [start])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [v, editing])
  useEffect(() => {
    // opened from the menu or by tapping the goal: the cursor goes straight in, at the end
    const el = ref.current
    if (editing && el) (el.focus(), el.setSelectionRange(el.value.length, el.value.length))
  }, [editing])
  const save = () => {
    if (v.trim() !== t.description.trim()) updateTracker(workspaceDoc, t.id, { description: v })
    setEditing(false)
    done()
  }
  if (!editing)
    return (
      <button className="tk-goal" title="Change the goal / notes" {...tap(() => setEditing(true))}>
        <NotebookPen size={14} aria-hidden />
        <span>{t.description.trim()}</span>
      </button>
    )
  return (
    <div className="tk-about">
      <textarea
        ref={ref}
        rows={2}
        value={v}
        maxLength={MAX_DESCRIPTION}
        placeholder="Goal or notes – e.g. 3 sets of 8–10 reps, seat at 4, rest 90 s"
        aria-label="Goal or notes"
        onChange={(e) => setV(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Escape' && (setV(t.description), e.currentTarget.blur())}
      />
    </div>
  )
}
