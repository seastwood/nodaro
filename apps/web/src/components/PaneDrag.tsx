import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine } from 'lucide-react'
import { Store, useStore } from '../lib/store'
import { nearestPlace, type SplitPlace } from '../lib/noteTabs'

/**
 * Dragging a note to an edge of the note area (lib/noteTabs' split layout): the second note's bar,
 * or a tab. Once the pointer has moved a little, the four edges show; the nearest one lights up
 * with the half the note would take. Letting go there puts it there; Escape, or letting go outside
 * the note area, leaves everything as it was. (Looks like the columns' drag: ColumnDrag.)
 */

const SLOP = 6
const AREA = '.note-split'
const LABEL: Record<SplitPlace, string> = { right: 'On the right', left: 'On the left', below: 'Below', above: 'Above' }
const ICON: Record<SplitPlace, typeof ArrowLeftToLine> = { right: ArrowRightToLine, left: ArrowLeftToLine, below: ArrowDownToLine, above: ArrowUpToLine }

type Drag = { name: string; x: number; y: number; area: DOMRect; over: SplitPlace | null }
const drag = new Store<{ d: Drag | null }>({ d: null })

/** where in the area a point is: the nearest edge, or null outside it */
function placeAt(area: DOMRect, x: number, y: number): SplitPlace | null {
  if (x < area.left || x > area.right || y < area.top || y > area.bottom) return null
  return nearestPlace((x - area.left) / area.width, (y - area.top) / area.height)
}

/** the click after a drag isn't a tap on what was dragged */
export function swallowClick() {
  const swallow = (ce: MouseEvent) => {
    ce.stopPropagation()
    ce.preventDefault()
  }
  window.addEventListener('click', swallow, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', swallow, true), 0)
}

/**
 * Call from a pointerdown on what can be dragged. A click (no real move) stays a click; after a
 * drag, the click that follows is swallowed. `home`: where it was pulled out of (the tab bar) –
 * back over it, this drag ends and `back` carries on there.
 */
export function startPaneDrag(e: { button: number; clientX: number; clientY: number }, name: string, onDrop: (place: SplitPlace) => void, home?: { over: (ev: PointerEvent) => boolean; back: (ev: PointerEvent) => void }) {
  if (e.button !== 0) return
  const x0 = e.clientX
  const y0 = e.clientY
  let on = false
  const end = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key, true)
    document.body.classList.remove('pane-dragging')
    drag.set({ d: null })
  }
  const move = (ev: PointerEvent) => {
    if (home?.over(ev)) {
      end()
      return home.back(ev)
    }
    if (!on) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < SLOP) return
      const el = document.querySelector(AREA)
      const area = el?.getBoundingClientRect()
      if (!area || area.width < 200 || area.height < 200) return end()
      on = true
      document.body.classList.add('pane-dragging')
      drag.set({ d: { name, x: ev.clientX, y: ev.clientY, area, over: null } })
    }
    const d = drag.get().d
    if (!d) return
    ev.preventDefault()
    drag.set({ d: { ...d, x: ev.clientX, y: ev.clientY, over: placeAt(d.area, ev.clientX, ev.clientY) } })
  }
  const up = () => {
    const over = drag.get().d?.over ?? null
    const was = on
    end()
    if (!was) return
    swallowClick()
    if (over) onDrop(over)
  }
  const cancel = () => end()
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return
    ev.stopPropagation()
    end()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
}

/** the edges to drop on, while a note is dragged (App shows it once) */
export function PaneDropLayer() {
  const d = useStore(drag, (s) => s.d)
  useEffect(() => () => drag.set({ d: null }), [])
  if (!d) return null
  const { area: a } = d
  const band = Math.min(56, a.width / 6, a.height / 6)
  const rectOf = (p: SplitPlace, whole: boolean) => {
    const w = whole ? a.width / 2 : band
    const h = whole ? a.height / 2 : band
    switch (p) {
      case 'left':
        return { left: a.left, top: a.top, width: w, height: a.height }
      case 'right':
        return { left: a.right - w, top: a.top, width: w, height: a.height }
      case 'above':
        return { left: a.left, top: a.top, width: a.width, height: h }
      case 'below':
        return { left: a.left, top: a.bottom - h, width: a.width, height: h }
    }
  }
  return createPortal(
    <div className="col-drop-layer pane-drop-layer" aria-live="polite">
      {(['left', 'right', 'above', 'below'] as SplitPlace[])
        .filter((p) => p !== d.over)
        .map((p) => (
          <div key={p} className="col-drop pane-drop-edge" style={rectOf(p, false)} />
        ))}
      {d.over &&
        (() => {
          const Icon = ICON[d.over]
          return (
            <div key={`on-${d.over}`} className="col-drop on" style={rectOf(d.over, true)}>
              <span className="col-drop-label">
                <Icon size={15} aria-hidden /> {LABEL[d.over]}
              </span>
            </div>
          )
        })()}
      <div className="col-drag-chip" style={{ left: d.x + 14, top: d.y + 14 }}>
        {d.name}
      </div>
    </div>,
    document.body,
  )
}
