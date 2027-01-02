import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight, Undo2 } from 'lucide-react'
import { JobRow } from './JobRow'
import { heldUp, refOf, refreshAfterChange, savedAsk, saveForLater, type QueueItem } from '../../lib/aiQueue'
import { safeLocalGet, safeLocalSet, useStore } from '../../lib/store'
import { scrollerOf } from '../../lib/keyboardGlide'
import { showToast } from '../../lib/toast'
import { markDone } from '../../lib/markDone'

const OPEN = 'later-open'

/**
 * Saved for later: what was waiting on you and can't be done yet, with your reason, folded until you open it. One that
 * other to-dos wait for (`all`: where to look for them) says so, as it still holds them up. In Tasks › AI and Jobs (`place`); unfoldSaved(place) opens it and scrolls to it.
 */
export function SavedForLater({ place, items, all, onOpen, where, onHandled }: { place: 'tasks' | 'jobs'; items: QueueItem[]; all: QueueItem[]; onOpen: (t: QueueItem) => void; where: (t: QueueItem) => ReactNode; onHandled: (t: QueueItem) => void }) {
  const [open, setOpen] = useState(() => safeLocalGet<boolean>(OPEN, false))
  const holds = useMemo(() => new Map(heldUp(all, true).map((h) => [refOf(h.why), h.items.length])), [all])
  const heading = useRef<HTMLButtonElement>(null)
  const asked = useStore(savedAsk, (s) => s[place])
  useEffect(() => {
    if (!asked) return
    savedAsk.set({ [place]: 0 })
    // (one asked for long ago, with nothing to show then, is over)
    if (Date.now() - asked > 30_000) return
    setOpen(true)
    safeLocalSet(OPEN, true)
    requestAnimationFrame(() => {
      // (not scrollIntoView: on a phone the list may still be sliding in, and that would shift the whole app sideways)
      const el = heading.current
      const box = el && scrollerOf(el)
      if (box) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 8
    })
  }, [asked, place])
  const toggle = () => {
    setOpen(!open)
    safeLocalSet(OPEN, !open)
  }
  const holding = items.filter((t) => holds.has(refOf(t))).length
  return (
    <>
      <button ref={heading} type="button" className="later-toggle" aria-expanded={open} onClick={toggle} title="What’s over to you but can’t be done yet. It isn’t counted as waiting on you.">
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
                    {t.state === 'question' && (
                      <button onClick={() => void markDone(t, 'done').catch((e) => showToast(`Couldn’t mark it done: ${(e as Error).message}`)).then(refreshAfterChange)} title="Nothing to answer: checks it off">
                        <Check size={14} /> Mark done
                      </button>
                    )}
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
