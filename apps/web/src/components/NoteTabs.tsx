import { useEffect, useRef } from 'react'
import { Columns2, X } from 'lucide-react'
import { getNotes, readNote } from '@nodaro/core'
import { useWorkspace, workspaceDoc } from '../lib/workspace'
import type { SplitPlace } from '../lib/noteTabs'
import { startPaneDrag } from './PaneDrag'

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
 * note's toolbar, so the toolbars line up when a second note is open. On iPad / computer a tab can
 * be dragged (mouse, trackpad or pencil) to an edge of the note area to open it there.
 */
export function NoteTabs({ ids, current, onOpen, onClose, onBeside }: Props) {
  useWorkspace() // titles change as they're typed
  const bar = useRef<HTMLDivElement>(null)
  // the open tab in view (a phone shows only a few)
  useEffect(() => {
    bar.current?.querySelector<HTMLElement>('.note-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current, ids.length])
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
          <div key={id} className={`note-tab${on ? ' on' : ''}`} role="presentation">
            <button
              role="tab"
              aria-selected={on}
              className="note-tab-go"
              title={t}
              onClick={() => !on && onOpen(id)}
              onAuxClick={(e) => e.button === 1 && (e.preventDefault(), onClose(id))}
              onPointerDown={(e) => {
                // (a finger scrolls the tabs sideways instead)
                if (!onBeside || on || e.pointerType === 'touch') return
                startPaneDrag(e, t, (p) => onBeside(id, p))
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
