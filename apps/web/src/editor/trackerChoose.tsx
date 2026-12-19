// Trackers (tracker.tsx): a new tracker, or one you already have.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Search, TrendingUp, X } from 'lucide-react'
import { PRESETS, createTracker, listTrackers, sessionDayLabel, sessionSummary, withIds, type TrackerData } from '@nodaro/core'
import { workspaceDoc } from '../lib/workspace'
import { tap } from './nodes'
import { useTrackersVersion, type Live, readLive, openState, PAGE, nearEnd } from './trackerState'

// --- new or existing ---------------------------------------------------------------

type Mine = { t: TrackerData; live: Live }
type ChooseSort = 'recent' | 'name' | 'most' | 'new'
export const SORTS: Record<ChooseSort, { label: string; by: (a: Mine, b: Mine) => number }> = {
  recent: { label: 'Last logged', by: (a, b) => b.live.lastT - a.live.lastT || a.t.name.localeCompare(b.t.name) },
  name: { label: 'Name A–Z', by: (a, b) => a.t.name.localeCompare(b.t.name, undefined, { numeric: true, sensitivity: 'base' }) },
  most: { label: 'Most logged', by: (a, b) => b.live.all.length - a.live.all.length || b.live.lastT - a.live.lastT },
  new: { label: 'Newest', by: (a, b) => b.t.createdAt - a.t.createdAt },
}
const SORT_KEY = 'rn-tracker-sort'

/** A new tracker (name and kind of fields) or one you already have (searched by name). */
export function Choose({ pick, cancel }: { pick: (id: string, name: string, byKey?: boolean) => void; cancel: () => void }) {
  const ver = useTrackersVersion()
  const [q, setQ] = useState('')
  const [preset, setPreset] = useState(PRESETS[0].key)
  const [sort, setSortState] = useState<ChooseSort>(() => {
    const v = localStorage.getItem(SORT_KEY)
    return v && v in SORTS ? (v as ChooseSort) : 'recent'
  })
  const setSort = (v: ChooseSort) => (localStorage.setItem(SORT_KEY, v), setSortState(v), setShown(PAGE))
  const [shown, setShown] = useState(PAGE)
  const inputRef = useRef<HTMLInputElement>(null)
  // the cursor goes in the name box, also when something (the editor, a toolbar) takes focus just after it appears
  useEffect(() => {
    let n = 0
    const f = () => {
      if (document.activeElement !== inputRef.current) inputRef.current?.focus({ preventScroll: true })
      if (++n < 3) r = requestAnimationFrame(f)
    }
    let r = requestAnimationFrame(f)
    return () => cancelAnimationFrame(r)
  }, [])
  const mine = useMemo(() => {
    const out = listTrackers(workspaceDoc)
      .filter((t) => !t.trashedAt)
      .map((t) => ({ t, live: readLive(t.id)! }))
    return out.sort(SORTS[sort].by)
  }, [ver, sort])
  const found = q.trim() ? mine.filter(({ t }) => t.name.toLowerCase().includes(q.trim().toLowerCase())) : mine
  const exact = mine.find(({ t }) => t.name.trim().toLowerCase() === q.trim().toLowerCase())
  const make = (byKey = false) => {
    const name = q.trim()
    if (!name) return
    const fields = withIds(PRESETS.find((p) => p.key === preset)!.fields)
    const id = createTracker(workspaceDoc, { name, fields })
    openState.set(id, true)
    pick(id, name, byKey)
  }
  return (
    <div className="tk-choose">
      <div className="tk-head">
        <TrendingUp size={16} />
        <strong>Tracker</strong>
        <span className="tk-muted">– sets, runs, sleep, habits…</span>
        <span style={{ flex: 1 }} />
        <button className="tk-icon" aria-label="Cancel" title="Cancel" {...tap(cancel)}>
          <X size={14} />
        </button>
      </div>
      <div className="tk-search">
        <Search size={15} />
        <input
          ref={inputRef}
          autoFocus
          value={q}
          placeholder={mine.length ? 'Find one, or name a new one' : 'Name it (e.g. Bench press, Sleep, Reading)'}
          aria-label="Tracker name"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (exact) pick(exact.t.id, exact.t.name, true)
            else make(true)
          }}
        />
      </div>
      {q.trim() && !exact && (
        <div className="tk-new">
          <span className="tk-muted">New “{q.trim()}”, recording:</span>
          <div className="tk-chips" role="radiogroup" aria-label="What it records">
            {PRESETS.map((p) => (
              <button key={p.key} role="radio" aria-checked={preset === p.key} className={`tk-add${preset === p.key ? ' on' : ''}`} {...tap(() => setPreset(p.key))}>
                {p.label}
              </button>
            ))}
          </div>
          <span className="tk-muted">You can change the fields any time.</span>
          <div className="tk-tools">
            <button className="tk-primary" {...tap(() => make())}>
              <Plus size={14} /> Make “{q.trim()}”
            </button>
          </div>
        </div>
      )}
      {found.length > 0 && (
        <div className="tk-list">
          <div className="tk-list-head">
            <span className="tk-muted">{q.trim() ? `${found.length} found` : `Your ${mine.length} tracker${mine.length === 1 ? '' : 's'} – one can be in several notes, with one history`}</span>
            {mine.length > 1 && (
              <select value={sort} aria-label="Sort trackers" onChange={(e) => setSort(e.target.value as ChooseSort)}>
                {Object.entries(SORTS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          {/* a scrolling area that shows more as it nears its end, so a long list isn't all drawn at once */}
          <div className="tk-scroll tk-picks" onScroll={(e) => nearEnd(e.currentTarget) && shown < found.length && setShown((n) => n + PAGE)}>
            {found.slice(0, shown).map(({ t, live }) => {
              const last = live.all[0]
              return (
                <button key={t.id} className="tk-pick" {...tap(() => pick(t.id, t.name))}>
                  <span className="tk-name">{t.name || 'Untitled'}</span>
                  <span className="tk-muted">{last ? `${sessionDayLabel(last.day)} · ${sessionSummary(last, t.fields, t.graph.field) || 'done'}` : 'not logged yet'}</span>
                </button>
              )
            })}
            {shown < found.length && (
              <button className="tk-link tk-more" {...tap(() => setShown((n) => n + PAGE))}>
                Show more ({found.length - shown})
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
