import { useEffect, useRef, useState } from 'react'
import { Link2, Star, X } from 'lucide-react'
import type { FieldDef, FieldValue } from '@nodaro/core'
import { fieldText, fieldValue, parseNumber } from '@nodaro/core/fields'
import { savedWords } from '../lib/liveItems'
import { getWorkspace, useNoteDetails, useWorkspace } from '../lib/workspace'
import { Popover } from './Popover'

interface Props {
  def: FieldDef
  value: FieldValue | undefined
  onChange: (value: FieldValue | null) => void
  onOpenNote: (noteId: string) => void
  readOnly?: boolean
  /** the note it's in (a link to itself isn't offered) */
  noteId: string
  /** who it's for, where its name isn't beside it */
  label?: string
  autoFocus?: boolean
}

/** One value of a note, to see and change: in the note and in the table. */
export function FieldInput(props: Props) {
  const { def, onChange, readOnly, label = def.name } = props
  const value = fieldValue(def, props.value)
  if (def.kind === 'link') return <LinkInput {...props} value={value} />
  if (def.kind === 'check') return <input type="checkbox" className="field-check" aria-label={label} checked={value === true} disabled={readOnly} onChange={(e) => onChange(e.target.checked ? true : null)} />
  if (def.kind === 'rating') {
    const n = Number(value ?? 0)
    if (readOnly)
      return (
        <span className="field-stars" role="img" aria-label={n ? `${label}: ${n} of 5 stars` : `${label}: no stars`}>
          {[1, 2, 3, 4, 5].map((i) => <Star key={i} size={16} className={i <= n ? 'on' : ''} />)}
        </span>
      )
    return (
      <span className="field-stars" role="group" aria-label={label}>
        {[1, 2, 3, 4, 5].map((i) => (
          <button key={i} type="button" aria-pressed={i <= n} aria-label={i === n ? 'Take the stars away' : `${i} star${i === 1 ? '' : 's'}`} onClick={() => onChange(i === n ? null : i)}>
            <Star size={16} className={i <= n ? 'on' : ''} aria-hidden />
          </button>
        ))}
      </span>
    )
  }
  if (readOnly) return <span className="field-text">{fieldText(def, value)}</span>
  if (def.kind === 'choice') {
    const has = String(value ?? '')
    const choices = def.choices ?? []
    return (
      <select aria-label={label} autoFocus={props.autoFocus} value={has} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">–</option>
        {choices.map((c) => <option key={c}>{c}</option>)}
        {/* (one that isn't a choice any more) */}
        {has && !choices.includes(has) && <option>{has}</option>}
      </select>
    )
  }
  return <TypedInput {...props} value={value} />
}

/** Words, a number or a date: saved a moment after typing, and when it's left. */
function TypedInput({ def, value, onChange, label = def.name, autoFocus }: Props) {
  const number = def.kind === 'number'
  // (a number with its unit, also while it's changed: text that changes as it's tapped would move the cursor)
  const shown = fieldText(def, value)
  /** what's typed and not saved yet */
  const [draft, setDraft] = useState<string | null>(null)
  const read = (s: string): FieldValue | null | undefined => {
    if (!s.trim()) return null
    return number ? (parseNumber(s, def.unit) ?? undefined) : s.trim()
  }
  const bad = draft !== null && read(draft) === undefined
  const latest = useRef({ draft, shown, value, onChange })
  latest.current = { draft, shown, value, onChange }
  const save = () => {
    const { draft, shown, onChange } = latest.current
    const v = draft === null || draft === shown ? undefined : read(draft)
    if (v !== undefined && v !== (latest.current.value ?? null)) onChange(v)
  }
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    if (draft === null) return
    const t = setTimeout(() => saveRef.current(), 500)
    return () => clearTimeout(t)
  }, [draft])
  // (closed with something typed just before)
  useEffect(() => () => saveRef.current(), [])
  return (
    <input
      type={def.kind === 'date' ? 'date' : 'text'}
      inputMode={number ? 'decimal' : undefined}
      className={`field-typed${bad ? ' bad' : ''}`}
      aria-label={label}
      aria-invalid={bad || undefined}
      title={bad ? 'That isn’t a number' : undefined}
      autoFocus={autoFocus}
      maxLength={def.kind === 'date' ? undefined : 2000}
      value={draft ?? shown}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => (save(), setDraft(null))}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

function LinkInput({ def, value, onChange, onOpenNote, readOnly, noteId, label = def.name }: Props) {
  const link = value as { note: string; title: string } | undefined
  const to = useNoteDetails(link?.note ?? '', 'openNotes')
  const [picking, setPicking] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const title = to ? to.title || 'Untitled' : link?.title || 'A note'
  return (
    <span className="field-link">
      {link && (
        <button type="button" className="field-link-to" onClick={() => onOpenNote(link.note)} title={`Open “${title}”`}>
          {title}
        </button>
      )}
      {!readOnly && !link && (
        <button type="button" ref={button} className="field-pick" aria-label={`Choose a note for ${label}`} aria-expanded={picking} onClick={() => setPicking(!picking)}>
          <Link2 size={14} aria-hidden /> Choose
        </button>
      )}
      {!readOnly && link && (
        <button type="button" className="field-pick" aria-label={`Remove the link to “${title}”`} onClick={() => onChange(null)}>
          <X size={14} aria-hidden />
        </button>
      )}
      {picking && (
        <Popover anchorRef={button} onClose={() => setPicking(false)}>
          <NotePick
            not={noteId}
            onPick={(id) => {
              setPicking(false)
              // (the title of a note in a locked or encrypted folder isn't written in another)
              onChange({ note: id, title: savedWords(id, '', getWorkspace().openNotes.find((n) => n.id === id)?.title ?? '').title })
            }}
          />
        </Popover>
      )}
    </span>
  )
}

function NotePick({ not, onPick }: { not: string; onPick: (id: string) => void }) {
  const { notes } = useWorkspace()
  const [q, setQ] = useState('')
  const words = q.trim().toLocaleLowerCase()
  const found = notes
    .filter((n) => !n.trashedAt && !n.template && n.id !== not && (n.title || 'untitled').toLocaleLowerCase().includes(words))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8)
  return (
    <div className="field-notes">
      <input autoFocus value={q} placeholder="Find a note" aria-label="Find a note" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && found[0] && (e.preventDefault(), onPick(found[0].id))} />
      {found.map((n) => (
        <button key={n.id} type="button" onClick={() => onPick(n.id)}>
          {n.title || 'Untitled'}
        </button>
      ))}
      {!found.length && <p className="hint">No notes with that in their title.</p>}
    </div>
  )
}
