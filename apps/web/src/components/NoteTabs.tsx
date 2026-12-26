import { useEffect, useRef } from 'react'
import { Columns2, X } from 'lucide-react'
import { getNotes, readNote } from '@nodaro/core'
import { useWorkspace, workspaceDoc } from '../lib/workspace'
import { announce } from '../lib/announce'
import { putTab, stepTab, tabs, type SplitPlace } from '../lib/noteTabs'
import { startPaneDrag, swallowClick } from './PaneDrag'
import { dragTab, holdTabs, overBar } from './tabDrag'

interface Props {
  ids: string[]
  current: string | null
  onOpen: (id: string) => void
  onClose: (id: string) => void
  /** iPad / computer: show this tab's note beside the open one */
  onBeside?: (id: string, place?: SplitPlace) => void
}

/**
 * The notes open in tabs, above the open note (lib/noteTabs). Shown once there are two: tap one to
 * flip to it, × to close it. A middle click closes it too, like a browser's. It sits under the
 * note's toolbar, so the toolbars line up when a second note is open. Hold a tab and drag it to put
 * it elsewhere in the bar (a mouse or pencil needn't hold: tabDrag.ts); a phone's edge swipes go
 * through them in that order. On iPad / computer a tab can be dragged out of the bar (mouse,
 * trackpad or pencil) to an edge of the note area to open it there.
 */
export function NoteTabs({ ids, current, onOpen, onClose, onBeside }: Props) {
  useWorkspace() // titles change as they're typed
  const bar = useRef<HTMLDivElement>(null)
  // the open tab in view (a phone shows only a few)
  useEffect(() => {
    bar.current?.querySelector<HTMLElement>('.note-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current, ids.length])
  // (a drag under way when the bar goes, or its tabs change, is off)
  const row = ids.join()
  useEffect(() => holdTabs(bar.current!, putTab), [row])
  const stopDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => stopDrag.current?.(), [row])
  const title = (id: string) => {
    const m = getNotes(workspaceDoc).get(id)
    return (m && readNote(m).title) || 'Untitled'
  }
  return (
    <div className="note-tabs" role="tablist" aria-label="Open notes" ref={bar}>
      {ids.map((id) => {
        const t = title(id)
        const on = id === current
        return (
          <div key={id} className={`note-tab${on ? ' on' : ''}`} data-tab={id} role="presentation">
            <button
              role="tab"
              aria-selected={on}
              className="note-tab-go"
              title={t}
              aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
              onClick={() => !on && onOpen(id)}
              onAuxClick={(e) => e.button === 1 && (e.preventDefault(), onClose(id))}
              onPointerDown={(e) => {
                // (a finger scrolls the bar, or holds a tab: holdTabs)
                if (e.button !== 0 || e.pointerType === 'touch' || !bar.current) return
                const [inBar, tab] = [bar.current, e.currentTarget.parentElement!]
                const beside = onBeside && !on ? onBeside : null
                stopDrag.current?.()
                stopDrag.current = dragTab(e, inBar, tab, (to) => putTab(id, to), swallowClick, beside
                  ? (ev, back) => startPaneDrag({ button: 0, clientX: ev.clientX, clientY: ev.clientY }, t, (p) => beside(id, p), { over: (at) => overBar(inBar, at), back })
                  : undefined)
              }}
              onKeyDown={(e) => {
                if (!e.altKey || !e.shiftKey || e.metaKey || e.ctrlKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                e.preventDefault()
                e.stopPropagation()
                moveTabBy(id, e.key === 'ArrowLeft' ? -1 : 1)
              }}
            >
              {t}
            </button>
            {onBeside && !on && (
              <button className="icon note-tab-side" aria-label={`Show “${t}” side by side`} title="Side by side with the open note" onClick={() => onBeside(id)}>
                <Columns2 size={13} />
              </button>
            )}
            <button className="icon note-tab-x" aria-label={`Close “${t}”`} title="Close tab" onClick={() => onClose(id)}>
              <X size={13} />
            </button>
          </div>
        )
      })}
    </div>
  )
}

/** one place left or right, without dragging (its keys, ⌘K); a screen reader hears where it is now */
export function moveTabBy(id: string, dir: 1 | -1) {
  const at = stepTab(id, dir)
  if (!at) return
  announce(`Tab ${at} of ${tabs.get().ids.length}`)
  requestAnimationFrame(() => {
    const tab = document.querySelector<HTMLElement>(`.note-tab[data-tab="${CSS.escape(id)}"]`)
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}
