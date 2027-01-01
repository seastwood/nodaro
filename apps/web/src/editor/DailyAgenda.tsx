import { useMemo, useState } from 'react'
import { row } from '../lib/keyboardNav'
import { ChevronDown, ChevronRight, Repeat as RepeatIcon } from 'lucide-react'
import { REPEAT_LABELS, completeDue, dailyAgenda, formatDue, formatTime, isoDate, noteDocName } from '@nodaro/core'
import { findTextFor } from '../lib/findText'
import { refuseIfReadOnly } from '../lib/readOnly'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { sync } from '../lib/sync'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'

const FOLDED = 'nodaro.dailyAgendaFolded'

/** Tick a dated to-do in its own note (a repeating one moves on to its next date). */
async function complete(noteId: string, dueId: string) {
  const { handle, close } = sync.open(noteDocName(noteId))
  try {
    await handle.loaded
    const next = completeDue(handle.doc, dueId)
    if (next) showToast(`Done – next due: ${formatDue(next)}`)
  } finally {
    close()
  }
}

/**
 * The top of a daily note: the to-dos from your other notes that are due on its day (and, on
 * today's note, the overdue ones), live – tick one here and it's ticked in its own note; tap one
 * to open it there. Nothing is copied into the daily note itself. Folds away (remembered).
 */
export function DailyAgenda({ noteId, onOpen }: { noteId: string; onOpen: (noteId: string, find?: string) => void }) {
  const ws = useWorkspace()
  const day = ws.openNotes.find((n) => n.id === noteId)?.daily ?? null
  const today = isoDate(new Date())
  const items = useMemo(() => (day ? dailyAgenda(ws.notes, day, today, noteId) : []), [ws.notes, day, today, noteId])
  const [folded, setFolded] = useState(() => safeLocalGet(FOLDED, false))
  if (!day) return null
  const label = day === today ? 'Due today' : day < today ? 'Was due that day' : 'Due that day'
  const overdue = items.filter((i) => i.overdue).length
  const toggle = () => {
    setFolded(!folded)
    safeLocalSet(FOLDED, !folded)
  }
  return (
    <section className="daily-agenda" aria-label={label}>
      <button className="daily-agenda-head" onClick={toggle} aria-expanded={!folded}>
        {folded ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
        <span>{label}</span>
        <span className="count">{items.length}</span>
        {overdue > 0 && <span className="daily-agenda-overdue">{overdue} overdue</span>}
      </button>
      {!folded &&
        (items.length ? (
          <ul role="grid" aria-label="Due this day">
            {items.map((r) => (
              <li key={r.id} {...row('note', { role: 'row', label: [r.text || 'Untitled item', r.overdue ? `overdue, ${formatDue(r.date)}` : r.time && formatTime(r.time), `in ${r.noteTitle}`].filter(Boolean).join(', ') })} className={r.overdue ? 'overdue' : ''} onClick={() => onOpen(r.noteId, findTextFor(r.text))}>
                <span role="gridcell" className="cell">
                <input
                  type="checkbox"
                  aria-label="Mark done"
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => (refuseIfReadOnly(r.noteId) ? void (e.target.checked = false) : void complete(r.noteId, r.id))}
                />
                </span>
                <span className="daily-agenda-text" role="gridcell">{r.text || 'Untitled item'}</span>
                <span className="daily-agenda-meta" role="gridcell">
                  {r.overdue ? formatDue(r.date) : r.time ? formatTime(r.time) : ''}
                  {r.repeat && <RepeatIcon size={11} aria-label={REPEAT_LABELS[r.repeat]} />}
                  {(r.overdue || r.time || r.repeat) && ' · '}
                  {r.noteTitle}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="daily-agenda-empty">
            {day === today ? 'Nothing due today.' : 'Nothing due that day.'} Add a date to a to-do in any note (type <kbd>!today</kbd>, <kbd>!friday</kbd>…) and it shows here on its day.
          </p>
        ))}
    </section>
  )
}
