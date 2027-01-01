// Workspace (Workspace.tsx): the bars that resize it beside the notes and share its height, and the side panel's toggle.
import { useEffect } from 'react'
import { PanelBottomClose, PanelBottomOpen, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, PanelTopClose, PanelTopOpen } from 'lucide-react'
import { safeLocalGet, safeLocalSet } from '../../lib/store'
import type { WsPlace, WsSide } from '../../lib/workspaceLayout'

/**
 * Beside the notes: its width (at the left or right) or height (along the
 * bottom), dragged at its edge toward the notes (double-click: half the screen
 * again), kept on this device. The notes keep at least 420px wide / 200px high.
 */
const DOCK_KEY = 'nodaro.workspaceDockWidth'
const DOCK_H_KEY = 'nodaro.workspaceDockHeight'
function setVar(name: string, v: number | null) {
  if (v == null) document.documentElement.style.removeProperty(name)
  else document.documentElement.style.setProperty(name, `${v}px`)
}
/** a bar that resizes by dragging: `size(ev)` gives the new size for the pointer, or null to leave it */
function barDrag(name: string, key: string, size: (ev: PointerEvent) => number) {
  return (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    let v: number | null = null
    const vertical = handle.getAttribute('aria-orientation') === 'vertical'
    document.body.classList.add(vertical ? 'col-resizing' : 'row-resizing')
    const move = (ev: PointerEvent) => {
      v = Math.round(size(ev))
      setVar(name, v)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      document.body.classList.remove('col-resizing', 'row-resizing')
      if (v != null) safeLocalSet(key, { v })
      // terminals fit themselves to the new size
      window.dispatchEvent(new Event('resize'))
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export function DockResizer({ place }: { place: WsPlace }) {
  const bottom = place === 'bottom'
  useEffect(() => {
    const w = safeLocalGet<{ v: number | null }>(DOCK_KEY, { v: null }).v
    setVar('--ws-dock-w', typeof w === 'number' ? Math.min(w, window.innerWidth - 420) : null)
    const h = safeLocalGet<{ v: number | null }>(DOCK_H_KEY, { v: null }).v
    setVar('--ws-dock-h', typeof h === 'number' ? Math.min(h, window.innerHeight - 200) : null)
  }, [])
  const start = barDrag(bottom ? '--ws-dock-h' : '--ws-dock-w', bottom ? DOCK_H_KEY : DOCK_KEY, (ev) =>
    bottom
      ? clamp(window.innerHeight - ev.clientY, 200, window.innerHeight - 200)
      : clamp(place === 'left' ? ev.clientX : window.innerWidth - ev.clientX, 360, window.innerWidth - 420),
  )
  return (
    <div
      className="ws-dock-resizer"
      role="separator"
      aria-orientation={bottom ? 'horizontal' : 'vertical'}
      aria-label="Drag to resize the workspace"
      onPointerDown={start}
      onDoubleClick={() => {
        setVar(bottom ? '--ws-dock-h' : '--ws-dock-w', null)
        safeLocalSet(bottom ? DOCK_H_KEY : DOCK_KEY, { v: null })
        window.dispatchEvent(new Event('resize'))
      }}
    />
  )
}

/** the top-bar button that hides or shows the side panel (Files, Git, Notes, Auto) */
export function SideToggle({ open, at, onToggle }: { open: boolean; at: WsSide; onToggle: () => void }) {
  const Icon = SIDE_ICONS[at][open ? 0 : 1]
  const label = open ? 'Hide the side panel' : 'Show the side panel (Files, Git, Notes, Auto)'
  return (
    <button className="icon ws-side-toggle" onClick={onToggle} aria-label={label} aria-pressed={open} title={label}>
      <Icon size={15} />
    </button>
  )
}

/** Keep width and height independently when the panel changes sides. */
export function SideResizer({ at }: { at: WsSide }) {
  const vertical = at === 'left' || at === 'right'
  const key = vertical ? 'nodaro.workspaceSideWidth' : 'nodaro.workspaceSideHeight'
  const name = vertical ? '--ws-side-w' : '--ws-side-h'
  useEffect(() => {
    const { v } = safeLocalGet<{ v: number | null }>(key, { v: null })
    setVar(name, typeof v === 'number' ? v : null)
  }, [name, key])
  const start = barDrag(name, key, (ev) => {
    const body = (ev.currentTarget as HTMLElement).closest('.ws-body')!.getBoundingClientRect()
    if (vertical) return clamp(at === 'left' ? ev.clientX - body.left : body.right - ev.clientX, 240, body.width - Math.min(180, body.width * 0.28))
    return clamp(at === 'top' ? ev.clientY - body.top : body.bottom - ev.clientY, Math.min(120, body.height * 0.45), body.height - Math.min(140, body.height * 0.35))
  })
  const label = 'Drag to resize the panel. Double-click to reset.'
  return (
    <div
      className={`ws-side-resizer at-${at}`}
      role="separator"
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-label={label}
      title={label}
      onPointerDown={start}
      onDoubleClick={() => (setVar(name, null), safeLocalSet(key, { v: null }), window.dispatchEvent(new Event('resize')))}
    />
  )
}

const SIDE_ICONS = {
  left: [PanelLeftClose, PanelLeftOpen],
  right: [PanelRightClose, PanelRightOpen],
  top: [PanelTopClose, PanelTopOpen],
  bottom: [PanelBottomClose, PanelBottomOpen],
} as const
