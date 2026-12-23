import { clampSplit, DEFAULT_SPLIT, setSplit, split, stackedSplit, useSplit } from '../lib/noteTabs'

/**
 * The line between the open note and the one beside (or under) it: drag it to give either more
 * room, double-click for half each. Arrow keys move it too. Works with a finger on iPad.
 */
export function SplitResizer() {
  const rows = stackedSplit(useSplit().place)
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const area = e.currentTarget.closest<HTMLElement>('.note-split')
    if (!area) return
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const { place } = split.get()
    const r = area.getBoundingClientRect()
    const room = stackedSplit(place) ? r.height : r.width
    let size = split.get().size
    document.body.classList.add(stackedSplit(place) ? 'split-resizing-rows' : 'split-resizing')
    const move = (ev: PointerEvent) => {
      const raw = place === 'right' ? (r.right - ev.clientX) / r.width : place === 'left' ? (ev.clientX - r.left) / r.width : place === 'below' ? (r.bottom - ev.clientY) / r.height : (ev.clientY - r.top) / r.height
      size = clampSplit(raw, room)
      // (straight onto the page while dragging; saved once let go)
      area.style.setProperty('--side-size', String(size))
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      document.body.classList.remove('split-resizing', 'split-resizing-rows')
      setSplit({ size })
      window.dispatchEvent(new Event('resize'))
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const { place, size } = split.get()
    // which key gives the second note more room
    const more = { right: 'ArrowLeft', left: 'ArrowRight', below: 'ArrowUp', above: 'ArrowDown' }[place]
    const less = { right: 'ArrowRight', left: 'ArrowLeft', below: 'ArrowDown', above: 'ArrowUp' }[place]
    if (e.key !== more && e.key !== less) return
    e.preventDefault()
    setSplit({ size: clampSplit(size + (e.key === more ? 0.05 : -0.05)) })
  }
  return (
    <div
      className="split-resizer"
      role="separator"
      tabIndex={0}
      aria-orientation={rows ? 'horizontal' : 'vertical'}
      aria-label="Resize the two notes"
      title="Drag to resize · double-click for half each"
      onPointerDown={start}
      onDoubleClick={() => setSplit({ size: DEFAULT_SPLIT.size })}
      onKeyDown={onKey}
    />
  )
}
