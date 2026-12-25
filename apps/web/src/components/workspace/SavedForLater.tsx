import { useMemo, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight, Undo2 } from 'lucide-react'
import { JobRow } from './JobRow'
import { heldUp, refOf, saveForLater, type QueueItem } from '../../lib/aiQueue'
import { safeLocalGet, safeLocalSet } from '../../lib/store'
import { showToast } from '../../lib/toast'

const OPEN = 'later-open'

/**
 * Saved for later: what was waiting on you and can't be done yet, with your reason, folded until you open it. One that
 * other to-dos wait for (`all`: where to look for them) says so, as it still holds them up. In Tasks › AI and Jobs.
 */
export function SavedForLater({ items, all, onOpen, where, onHandled }: { items: QueueItem[]; all: QueueItem[]; onOpen: (t: QueueItem) => void; where: (t: QueueItem) => ReactNode; onHandled: (t: QueueItem) => void }) {
  const [open, setOpen] = useState(() => safeLocalGet<boolean>(OPEN, false))
  const holds = useMemo(() => new Map(heldUp(all, true).map((h) => [refOf(h.why), h.items.length])), [all])
  const toggle = () => {
    setOpen(!open)
    safeLocalSet(OPEN, !open)
  }
  const holding = items.filter((t) => holds.has(refOf(t))).length
  return (
    <>
      <button type="button" className="later-toggle" aria-expanded={open} onClick={toggle} title="What’s over to you but can’t be done yet. It isn’t counted as waiting on you.">
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        Saved for later · {items.length}
        {!open && holding > 0 && <span className="wjob-held">{holding === 1 ? '1 holds up others' : `${holding} hold up others`}</span>}
      </button>
      {open && (
        <ul role="grid" aria-label="Saved for later">
          {items.map((t) => {
            const n = holds.get(refOf(t))
            return (
              <JobRow
                key={refOf(t)}
                text={t.text}
                note={[t.laterWhy, t.note].filter(Boolean).join(' · ')}
                onOpen={() => onOpen(t)}
                pill={<span className="ai-pill later">{t.state === 'question' ? 'Asks you' : 'For you'}</span>}
                meta={
                  <>
                    {n && <span className="wjob-held">Still holds up {n}</span>}
                    {where(t)}
                  </>
                }
                foot={
                  <>
                    <button onClick={() => void saveForLater(t, null).catch((e) => showToast(`Couldn’t bring it back: ${(e as Error).message}`))} title="Waiting on you again">
                      <Undo2 size={14} /> Bring back
                    </button>
                    {t.state === 'needs' && (
                      <button onClick={() => onHandled(t)} title="You’ve done what it needed">
                        <Check size={14} /> Mark handled
                      </button>
                    )}
                  </>
                }
              />
            )
          })}
        </ul>
      )}
    </>
  )
}
