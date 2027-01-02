import { useEffect, useReducer, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { ShelfEntry } from '../lib/bookShelf'
import { placeKey, type ReadingPlace } from '../lib/readingPlaces'
import { addTime, emptyTime, localDay, remaining, statsMap, type Time } from '../lib/readingStats'
import { workspaceDoc } from '../lib/workspace'

function duration(ms: number) {
  const min = Math.round(ms / 60000)
  if (ms < 60000) return ms ? Math.max(1, Math.round(ms / 1000)) + ' sec' : '0 min'
  return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + (min % 60) + ' min'
}
function summary(t: Time) {
  return [duration(t.read) + ' read', t.aloud && duration(t.aloud) + ' aloud'].filter(Boolean).join(' · ')
}

export function ReadingStats({ books, places, close }: { places: Map<string, ReadingPlace> | null; books: ShelfEntry[]; close: () => void }) {
  const [month, setMonth] = useState(() => new Date(new Date().setDate(1)))
  const [day, setDay] = useState('')
  const map = statsMap(workspaceDoc)
  const [, refresh] = useReducer((n) => n + 1, 0)
  useEffect(() => {
    map.observe(refresh)
    return () => map.unobserve(refresh)
  }, [map])

  // Resolve against the current shelf on every render, including after a folder locks.
  const byCopy = new Map<string, ShelfEntry>()
  for (const b of books)
    for (const c of b.copies) {
      byCopy.set(placeKey(c.noteId, c.file), b)
      const files = c.key ? places?.get(placeKey(c.noteId, c.key))?.statsFiles : undefined
      for (const file of files ?? []) byCopy.set(placeKey(c.noteId, file), b)
    }
  const days = new Map<string, Time>()
  const totals = new Map<ShelfEntry, Time>()
  const selected = new Map<ShelfEntry, Time>()
  const sum = emptyTime()
  map.forEach((time, key) => {
    const [note, file, , date] = key.split(' ')
    const b = byCopy.get(placeKey(note, file))
    if (!b) return
    days.set(date, addTime(days.get(date) ?? emptyTime(), time))
    totals.set(b, addTime(totals.get(b) ?? emptyTime(), time))
    if (!day || date === day) {
      selected.set(b, addTime(selected.get(b) ?? emptyTime(), time))
      addTime(sum, time)
    }
  })
  const shift = (n: number) => {
    setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))
    setDay('')
  }
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  return (
    <div
      className="dialog-backdrop"
      onClick={close}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <div className="dialog reading-stats" role="dialog" aria-modal="true" aria-label="Reading statistics" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>Reading statistics</h2>
          <button className="icon" autoFocus aria-label="Close statistics" onClick={close}>
            <X size={18} />
          </button>
        </header>
        <div className="stats-month">
          <button className="icon" aria-label="Previous month" onClick={() => shift(-1)}>
            <ChevronLeft />
          </button>
          <strong aria-live="polite">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong>
          <button className="icon" aria-label="Next month" disabled={localDay(month).slice(0, 7) >= localDay(new Date()).slice(0, 7)} onClick={() => shift(1)}>
            <ChevronRight />
          </button>
        </div>
        <div className="stats-days">
          {'Mo Tu We Th Fr Sa Su'.split(' ').map((d) => (
            <small key={d}>{d}</small>
          ))}
          {Array.from({ length: count }, (_, i) => {
            const date = new Date(month.getFullYear(), month.getMonth(), i + 1)
            const key = localDay(date)
            const time = days.get(key)
            const label = date.toLocaleDateString(undefined, { dateStyle: 'full' }) + ', ' + (time ? summary(time) : 'No reading')
            return (
              <button
                key={key}
                style={{ gridColumnStart: i ? undefined : ((month.getDay() + 6) % 7) + 1 }}
                disabled={!time}
                aria-label={label}
                title={label}
                aria-pressed={day === key}
                onClick={() => setDay(day === key ? '' : key)}
              >
                {i + 1}
              </button>
            )
          })}
        </div>
        <h3 aria-live="polite">
          {day ? new Date(day + 'T12:00').toLocaleDateString(undefined, { dateStyle: 'medium' }) : 'All time'} · {summary(sum)}
        </h3>
        {day && <button onClick={() => setDay('')}>Show all time</button>}
        {Array.from(selected, ([b, time]) => {
          const left = remaining(totals.get(b)!, b.progress)
          return (
            <p key={b.id}>
              <strong>{b.title}</strong>
              <br />
              {summary(time)} · {b.state === 'finished' ? 'Finished' : left === null ? 'Read on to estimate time left' : 'About ' + duration(left) + ' left'}
            </p>
          )
        })}
        {!days.size && <p>Turn a few pages in Nodaro to see your reading time here.</p>}
        <small>
          Choose a marked day to see its totals. Pages count from 5 seconds to 2 minutes between turns. Time left uses your forward reading pace. KOReader syncs
          your place only.
        </small>
      </div>
    </div>
  )
}
