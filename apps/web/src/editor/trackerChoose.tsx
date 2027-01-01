// Trackers (tracker.tsx): a new tracker, or one you already have.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Search, TrendingUp, X } from 'lucide-react'
import { PRESETS, createTracker, listTrackers, sessionDayLabel, sessionSummary, trackerCategories, trackerMatches, updateTracker, wasLogged, withIds, type TrackerData } from '@nodaro/core'
import { workspaceDoc } from '../lib/workspace'
import { tap } from './nodes'
import { calm } from './tracker'
import { CategorySelect } from './trackerEdit'
import { useTrackersVersion, type Live, readLive, openState, PAGE, nearEnd } from './trackerState'

// --- new or existing ---------------------------------------------------------------

type Mine = { t: TrackerData; live: Live }
type ChooseSort = 'recent' | 'name' | 'most' | 'new'
export const SORTS: Record<ChooseSort, { label: string; by: (a: Mine, b: Mine) => number }> = {
  recent: { label: 'Last logged', by: (a, b) => b.live.lastT - a.live.lastT || a.t.name.localeCompare(b.t.name) },
  name: { label: 'Name A–Z', by: (a, b) => a.t.name.localeCompare(b.t.name, undefined, { numeric: true, sensitivity: 'base' }) },
  most: { label: 'Most logged', by: (a, b) => b.live.all.filter(wasLogged).length - a.live.all.filter(wasLogged).length || b.live.lastT - a.live.lastT },
  new: { label: 'Newest', by: (a, b) => b.t.createdAt - a.t.createdAt },
}
const SORT_KEY = 'rn-tracker-sort'

/** A new tracker (name and kind of fields) or one you already have (searched by name or category). */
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
  const categories = useMemo(() => trackerCategories(mine.map((m) => m.t)), [mine])
  // null: all of them; '': the ones without a category
  const [only, setOnlyState] = useState<string | null>(null)
  const setOnly = (c: string | null) => (setOnlyState(c), setShown(PAGE))
  // the last tracker of the chosen category was moved to another: back to all
  const cat = only === null || mine.some(({ t }) => t.category.toLowerCase() === only.toLowerCase()) ? only : null
  const [sorting, setSorting] = useState(false)
  // typing looks through every category, so nothing is missed because of a filter left on
  const found = q.trim() ? mine.filter(({ t }) => trackerMatches(t, q.trim())) : cat === null ? mine : mine.filter(({ t }) => t.category.toLowerCase() === cat.toLowerCase())
  const [newCat, setNewCat] = useState<string | null>(null)
  const newCategory = newCat ?? cat ?? ''
  const exact = mine.find(({ t }) => t.name.trim().toLowerCase() === q.trim().toLowerCase())
  const make = (byKey = false) => {
    const name = q.trim()
    if (!name) return
    const fields = withIds(PRESETS.find((p) => p.key === preset)!.fields)
    const id = createTracker(workspaceDoc, { name, fields, category: newCategory })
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
            <CategorySelect value={newCategory} onChange={setNewCat} />
            <button className="tk-primary" {...calm(() => make())}>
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
          {!q.trim() && mine.length > 1 && (
            <div className="tk-chips" role="group" aria-label="Categories">
              {categories.length > 0 &&
                [{ key: null, label: 'All', n: mine.length }, ...categories.map((c) => ({ key: c.name, label: c.name, n: c.count })), { key: '', label: 'No category', n: mine.filter(({ t }) => !t.category).length }]
                  .filter((c) => c.n > 0)
                  .map((c) => (
                    <button key={c.key ?? '*'} aria-pressed={cat === c.key} className={`tk-add${cat === c.key ? ' on' : ''}`} {...tap(() => setOnly(c.key))}>
                      {c.label} <span className="tk-muted">{c.n}</span>
                    </button>
                  ))}
              <button className={`tk-add tk-sort${sorting ? ' on' : ''}`} aria-pressed={sorting} {...calm(() => setSorting((v) => !v))}>
                {sorting ? 'Done' : categories.length ? 'Set categories' : 'Sort into categories'}
              </button>
            </div>
          )}
          {/* a scrolling area that shows more as it nears its end, so a long list isn't all drawn at once */}
          <div className="tk-scroll tk-picks" onScroll={(e) => nearEnd(e.currentTarget) && shown < found.length && setShown((n) => n + PAGE)}>
            {found.slice(0, shown).map(({ t, live }) => {
              const last = live.all.find(wasLogged)
              if (sorting && !q.trim())
                return (
                  <div key={t.id} className="tk-sort-row">
                    <span className="tk-name">{t.name || 'Untitled'}</span>
                    <CategorySelect label={`Category of ${t.name || 'Untitled'}`} value={t.category} onChange={(category) => updateTracker(workspaceDoc, t.id, { category })} />
                  </div>
                )
              return (
                <button key={t.id} className="tk-pick" {...calm(() => pick(t.id, t.name))}>
                  <span className="tk-name">{t.name || 'Untitled'}</span>
                  <span className="tk-muted">
                    {t.category && `${t.category} · `}
                    {last ? `${sessionDayLabel(last.day)} · ${sessionSummary(last, t.fields, t.graph.field) || 'done'}` : 'not logged yet'}
                  </span>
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
