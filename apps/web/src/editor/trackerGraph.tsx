// Trackers (tracker.tsx): the bigger graph and the small one in the folded row.
import { useEffect, useRef, useState } from 'react'
import { formatValue, sessionDayLabel, updateTracker, type GraphHow, type GraphPoint, type TrackerData, type TrackerField } from '@nodaro/core'
import { workspaceDoc } from '../lib/workspace'
import { numeric, HOW_LABEL } from './trackerState'

// --- graphs ------------------------------------------------------------------------

export function path(points: { value: number }[], w: number, h: number, pad: number) {
  const vs = points.map((p) => p.value)
  const lo = Math.min(...vs)
  const hi = Math.max(...vs)
  const span = hi - lo || 1
  const x = (i: number) => pad + (points.length === 1 ? (w - 2 * pad) / 2 : (i * (w - 2 * pad)) / (points.length - 1))
  const y = (v: number) => (hi === lo ? h / 2 : pad + (1 - (v - lo) / span) * (h - 2 * pad))
  return { d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(''), x, y, lo, hi }
}

/** The small graph on a folded tracker: the last 20 sessions. */
export function Spark({ points }: { points: { value: number }[] }) {
  const pts = points.slice(-20)
  const { d, x, y } = path(pts, 72, 24, 3)
  const up = pts.at(-1)!.value >= pts[0].value
  return (
    <svg className={`tk-spark${up ? ' up' : ' down'}`} width="72" height="24" viewBox="0 0 72 24" aria-hidden="true">
      <path d={d} fill="none" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(pts.length - 1)} cy={y(pts.at(-1)!.value)} r="2.2" />
    </svg>
  )
}

/** A value of a field with its unit: "130 lb", "32:10", "5 reps". */
function fmtField(f: TrackerField, v: number, nameless = false) {
  if (f.kind === 'time') return formatValue('time', v)
  const n = formatValue('number', v)
  if (f.unit) return `${n} ${f.unit}`
  return nameless || !f.name ? n : `${n} ${f.name.toLowerCase()}`
}

/** Its width on screen, so the graph is drawn at its real size (dots stay round). */
function useWidth(ref: React.RefObject<HTMLElement | null>, fallback: number) {
  const [w, setW] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => el.clientWidth && setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return w
}

export function Graph({ t, field, points }: { t: TrackerData; field: TrackerField; points: GraphPoint[] }) {
  const [sel, setSel] = useState<number | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const W = useWidth(boxRef, 320)
  const H = 96
  const pts = points.slice(-Math.max(8, Math.floor(W / 14)))
  const main = path(pts, W, H, 8)
  const alsoField = t.fields.find((f) => f.id === t.graph.also) ?? null
  // the second line, on its own scale (reps and pounds don't share one); its sessions without a value are skipped
  const alsoPts = alsoField ? pts.map((p, i) => ({ i, value: p.also })).filter((p): p is { i: number; value: number } => p.value !== null) : []
  const second = alsoPts.length ? path(alsoPts, W, H, 8) : null
  const alsoD = second ? alsoPts.map((p, k) => `${k ? 'L' : 'M'}${main.x(p.i).toFixed(1)},${second.y(p.value).toFixed(1)}`).join('') : ''
  const shown = sel !== null ? pts[sel] : pts.at(-1)!
  const graphable = t.fields.filter((f) => numeric(f) || f.kind === 'check')
  const others = t.fields.filter((f) => numeric(f) && f.id !== field.id)
  const hows: GraphHow[] = field.kind === 'check' ? [] : ['top', 'total', 'avg']
  const set = (patch: Partial<TrackerData['graph']>) => updateTracker(workspaceDoc, t.id, { graph: { ...t.graph, ...patch } })
  const joint = alsoField && !alsoField.unit && alsoField.kind === 'number' && t.graph.how === 'top' ? ' × ' : ' · '
  return (
    <div className="tk-graph">
      <div className="tk-graph-head">
        <select value={field.id} aria-label="Graph which field" onChange={(e) => set({ field: e.target.value, also: t.graph.also === e.target.value ? null : t.graph.also })}>
          {graphable.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name || 'Field'}
            </option>
          ))}
        </select>
        {others.length > 0 && field.kind !== 'check' && (
          <select value={alsoField?.id ?? ''} aria-label="And beside it" onChange={(e) => set({ also: e.target.value || null })}>
            <option value="">only</option>
            {others.map((f) => (
              <option key={f.id} value={f.id}>
                + {f.name || 'Field'}
              </option>
            ))}
          </select>
        )}
        {hows.length > 0 && (
          <select value={t.graph.how} aria-label="Per session" onChange={(e) => set({ how: e.target.value as GraphHow })}>
            {hows.map((h) => (
              <option key={h} value={h}>
                {HOW_LABEL[h]} per session
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="tk-graph-val">
        {fmtField(field, shown.value)}
        {alsoField && shown.also !== null && (
          <span className="tk-also">
            {joint}
            {fmtField(alsoField, shown.also)}
          </span>
        )}{' '}
        <small>{sessionDayLabel(shown.day)}</small>
      </div>
      <div ref={boxRef} className="tk-chart-box">
        <svg className="tk-chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} onPointerLeave={() => setSel(null)}>
          {alsoD && alsoPts.length > 1 && <path className="tk-line2" d={alsoD} fill="none" strokeWidth="1.6" strokeDasharray="4 3" strokeLinejoin="round" strokeLinecap="round" />}
          {second && alsoPts.map((p) => <circle key={`a${p.i}`} className={`tk-dot2${p.i === sel ? ' sel' : ''}`} cx={main.x(p.i)} cy={second.y(p.value)} r={p.i === sel ? 3.5 : 2.2} />)}
          {pts.length > 1 && <path d={main.d} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
          {pts.map((p, i) => (
            <circle key={p.day} cx={main.x(i)} cy={main.y(p.value)} r={i === sel ? 4.5 : 3} className={i === sel ? 'sel' : ''} />
          ))}
          {/* wide, invisible targets: a finger finds a session easily */}
          {pts.map((p, i) => (
            <rect
              key={`h${p.day}`}
              x={main.x(i) - W / pts.length / 2}
              y={0}
              width={W / pts.length}
              height={H}
              fill="transparent"
              onPointerEnter={() => setSel(i)}
              onPointerDown={() => setSel(i)}
            />
          ))}
        </svg>
      </div>
      <div className="tk-graph-foot tk-muted">
        <span>{sessionDayLabel(pts[0].day)}</span>
        {alsoField ? (
          <span className="tk-legend">
            <i className="k1" /> {field.name} {fmtField(field, main.lo, true)}–{fmtField(field, main.hi)}
            {second && (
              <>
                {' '}
                <i className="k2" /> {alsoField.name} {fmtField(alsoField, second.lo, true)}–{fmtField(alsoField, second.hi, true)}
              </>
            )}
          </span>
        ) : (
          <span>
            {fmtField(field, main.lo, true)} – {fmtField(field, main.hi)} · {points.length} session{points.length === 1 ? '' : 's'}
          </span>
        )}
      </div>
    </div>
  )
}
