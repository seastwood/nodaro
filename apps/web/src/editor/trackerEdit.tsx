// Trackers (tracker.tsx): its menu, what it's for, and its fields.
import { useEffect, useRef, useState } from 'react'
import { BetweenHorizontalEnd, BetweenHorizontalStart, ArrowDown, ArrowDownToLine, ArrowUp, Check, Copy, NotebookPen, Pencil, Plus, Scissors, Tag, Trash2, X } from 'lucide-react'
import { CATEGORY_IDEAS, FIELD_CHOICES, MAX_DAY_NOTE, MAX_DESCRIPTION, listTrackers, newId, setDayNote, trackerCategories, updateTracker, type FieldKind, type TrackerData, type TrackerField } from '@nodaro/core'
import { workspaceDoc } from '../lib/workspace'
import { tap } from './nodes'
import { calm } from './tracker'
import { type NoteTools } from './trackerState'

const NEW_CATEGORY = '\u0000new'

/** Which category a tracker is in: none, one of yours (or a few ideas until you have some), or a new one. */
export function CategorySelect({ value, onChange, label = 'Category' }: { value: string; onChange: (c: string) => void; label?: string }) {
  const mine = trackerCategories(listTrackers(workspaceDoc).filter((t) => !t.trashedAt)).map((c) => c.name)
  const has = (c: string) => mine.some((m) => m.toLowerCase() === c.toLowerCase())
  if (value && !has(value)) mine.push(value)
  const ideas = CATEGORY_IDEAS.filter((c) => !has(c))
  return (
    <select
      className="tk-category"
      value={mine.find((m) => m.toLowerCase() === value.toLowerCase()) ?? ''}
      aria-label={label}
      onChange={(e) => {
        if (e.target.value !== NEW_CATEGORY) return onChange(e.target.value)
        const name = window.prompt('Name of the new category')?.trim()
        if (name) onChange(mine.find((m) => m.toLowerCase() === name.toLowerCase()) ?? name)
      }}
    >
      <option value="">No category</option>
      {mine.map((c) => (
        <option key={c}>{c}</option>
      ))}
      {ideas.length > 0 && (
        <optgroup label="Ideas">
          {ideas.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </optgroup>
      )}
      <option value={NEW_CATEGORY}>New category…</option>
    </select>
  )
}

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
      <label className="tk-menu-category" title="To find it among your other trackers">
        <Tag size={14} aria-hidden />
        <CategorySelect value={t.category} onChange={(category) => updateTracker(workspaceDoc, t.id, { category })} />
      </label>
      {noteTools && (
        <>
          <button title="Move up in the note" {...tap(noteTools.up)}>
            <ArrowUp size={14} /> Up
          </button>
          <button title="Move down in the note" {...tap(noteTools.down)}>
            <ArrowDown size={14} /> Down
          </button>
          <button title="Write above this tracker" {...calm(run(() => noteTools.line('above')))}>
            <BetweenHorizontalEnd size={14} /> Line above
          </button>
          <button title="Write below this tracker" {...calm(run(() => noteTools.line('below')))}>
            <BetweenHorizontalStart size={14} /> Line below
          </button>
          <button title="Put another tracker above this one" {...calm(run(() => noteTools.add('above')))}>
            <Plus size={14} /> Tracker above
          </button>
          <button title="Put another tracker below this one" {...calm(run(() => noteTools.add('below')))}>
            <Plus size={14} /> Tracker below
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
          {noteTools.outOfTable && (
            <button title="Move it out of the table, to just below it" {...calm(noteTools.outOfTable)}>
              <ArrowDownToLine size={14} /> Out of the table
            </button>
          )}
          <button title="Take it out of this note (its history is kept)" {...calm(noteTools.remove)}>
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

/** A few words with a tracker: shown as text, a tap changes them, and leaving the box saves them (Escape doesn't). */
function Words({ value, start, title, label, placeholder, max, save, done }: { value: string; start: boolean; title: string; label: string; placeholder: string; max: number; save: (v: string) => void; done: () => void }) {
  const [v, setV] = useState(value)
  const [editing, setEditing] = useState(start)
  const ref = useRef<HTMLTextAreaElement>(null)
  // typed but not saved yet (null: nothing): what another device changes meanwhile isn't undone by only looking
  const typed = useRef<string | null>(null)
  useEffect(() => {
    if (typed.current === null) setV(value)
  }, [value])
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
    // opened from a button or by tapping the words: the cursor goes straight in, at the end
    const el = ref.current
    if (editing && el) (el.focus(), el.setSelectionRange(el.value.length, el.value.length))
  }, [editing])
  const keep = () => {
    const t = typed.current
    typed.current = null
    if (t !== null && t.trim() !== value.trim()) save(t)
  }
  // gone while typed in (the day turned at midnight, the note closed): saved all the same
  const last = useRef(keep)
  last.current = keep
  useEffect(() => () => last.current(), [])
  if (!editing)
    return (
      <button className="tk-goal" title={title} {...tap(() => setEditing(true))}>
        <NotebookPen size={14} aria-hidden />
        <span>{value.trim()}</span>
      </button>
    )
  return (
    <div className="tk-about">
      <textarea
        ref={ref}
        rows={2}
        value={v}
        maxLength={max}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => (setV(e.target.value), (typed.current = e.target.value))}
        onBlur={() => {
          keep()
          setEditing(false)
          done()
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          typed.current = null
          setV(value)
          e.currentTarget.blur()
        }}
      />
    </div>
  )
}

/** What the tracker is for: the goal ("3 sets of 8–10 reps"), how to do it… Shown under its name. */
export function About({ t, start, done }: { t: TrackerData; start: boolean; done: () => void }) {
  return (
    <Words
      value={t.description}
      start={start}
      title="Change the goal / notes"
      label="Goal or notes"
      placeholder="Goal or notes – e.g. 3 sets of 8–10 reps, seat at 4, rest 90 s"
      max={MAX_DESCRIPTION}
      save={(description) => updateTracker(workspaceDoc, t.id, { description })}
      done={done}
    />
  )
}

/** What you want to remember about one day ("assisted pull-ups today"). */
export function DayNote({ trackerId, day, note, start, done }: { trackerId: string; day: string; note: string; start: boolean; done: () => void }) {
  return (
    <Words
      value={note}
      start={start}
      title="Change this day’s note"
      label="Note for this day"
      placeholder="About this day – e.g. assisted, sore shoulder"
      max={MAX_DAY_NOTE}
      save={(text) => setDayNote(workspaceDoc, trackerId, day, text)}
      done={done}
    />
  )
}
