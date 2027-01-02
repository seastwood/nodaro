import { useState } from 'react'
import { Bot, Check, FastForward, MessageCircle, Play } from 'lucide-react'
import { JobRow } from './JobRow'
import { isForYou, postQueue, refOf, refreshAfterChange, unblock, type Halted, type Held, type QueueItem, type QueueWhy } from '../../lib/aiQueue'
import { startNow } from '../../lib/aiStart'
import { markDone } from '../../lib/markDone'
import { showToast } from '../../lib/toast'

/**
 * Held up by you: what other to-dos wait for (however far down the line) and only you can settle, the one holding up
 * most first, each with its fix right there. Above Up next in Tasks › AI and the Workspace's Jobs.
 */

const clip = (t: string, n = 60) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t)
const named = (t: { text: string }) => (t.text ? `“${clip(t.text)}”` : 'a to-do in a locked note')

const PILL: Record<'question' | 'todo' | 'dropped' | 'loop' | 'unreachable', string> = {
  question: 'Asks you',
  todo: 'Not with AI',
  dropped: 'Dropped',
  loop: 'Goes in a circle',
  unreachable: 'No AI can open it',
}
const SAYS = {
  question: 'An AI asked you something about it and goes on once you answer.',
  todo: 'No AI is on this one: mark it done if it’s finished, or hand it to AI.',
  dropped: 'An AI gave up on it, so it won’t get done by itself.',
  loop: 'These to-dos wait for each other, so none of them can ever start.',
  unreachable: 'It’s Ready for AI, but no AI may open its note (a locked folder, or one no AI app or project can see). Move it to a note they can see, or do it yourself.',
}

/** What a waiting to-do comes down to, in words (empty: only what it comes after, which is moving). `number`: a to-do's place in the list shown. */
export function waitText(t: QueueItem, number: (ref: string) => number | undefined): string {
  // (one saved for later still holds it up, but isn't the one to do now)
  const you = (t.why ?? []).filter(isForYou).sort((a, b) => Number(Boolean(a.later)) - Number(Boolean(b.later)))
  if (you.length) {
    const w = you[0]
    const more = you.length > 1 ? ` (and ${you.length - 1} more)` : ''
    if (w.kind === 'question') return `Needs your answer on ${named(w)}${w.later ? ', which you saved for later' : ''}${more}`
    if (w.kind === 'dropped') return `Needs you: AI dropped ${named(w)}${more}`
    if (w.kind === 'loop') return `Needs you: it goes in a circle with ${named(w)}${more}`
    if (w.kind === 'unreachable') return `Needs you: no AI can open the note of ${named(w)}${more}`
    return `Needs you: ${named(w)} isn’t with AI${more}`
  }
  const again = (t.why ?? []).find((w) => w.again)
  if (again) return `${named(again)} was done, but your follow-up opened it again`
  const working = (t.why ?? []).find((w) => w.kind === 'working')
  if (working) return `AI is working on ${named(working)}`
  // the one that has to go first, when that isn't what it comes after itself
  const first = (t.why ?? []).find((w) => !t.after.some((a) => a.noteId === w.noteId && a.text === w.text))
  if (!first) return ''
  const n = number(refOf(first))
  return `First in line: ${n ? `#${n}` : named(first)}`
}

export function HeldUp({ held, halted = [], onOpen }: { held: Held[]; halted?: Halted[]; onOpen: (w: { noteId: string; aiId: string }) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key)
    try {
      await fn()
      if (done) showToast(done)
    } catch (e) {
      showToast(`Couldn’t do that: ${(e as Error).message}`)
    }
    await refreshAfterChange()
    setBusy(null)
  }
  const waits = (items: QueueItem[]) => `Waiting for it: ${items.slice(0, 3).map(named).join(', ')}${items.length > 3 ? ` and ${items.length - 3} more` : ''}`
  return (
    <ul role="grid" aria-label="Held up by you">
      {halted.map((h) => {
        const key = `halted:${h.id}`
        return (
          <JobRow
            key={key}
            text={h.kind === 'pause' ? `${h.name} is paused` : `${h.name} stopped`}
            note={h.kind === 'pause' ? `Nothing starts until you continue. Next: ${named(h.next)}` : h.reason}
            strongNote
            onOpen={() => onOpen(h.next)}
            pill={<span className="ai-pill question">Holds up {h.count}</span>}
            foot={
              h.kind === 'pause' ? (
                <button className="main" disabled={busy === key} onClick={() => void act(key, () => postQueue('pause', { noteId: h.next.noteId, aiId: h.next.aiId, pause: false }))}>
                  <Play size={14} /> Continue
                </button>
              ) : (
                <button className="main" disabled={busy === key} onClick={() => void act(key, startNow)}>
                  <Play size={14} /> Start again
                </button>
              )
            }
          />
        )
      })}
      {held.map(({ why: w, items }) => {
        const key = refOf(w)
        const kind = w.kind as keyof typeof PILL
        // (in a locked note: it can only be opened there, or not waited for)
        const seen = Boolean(w.title)
        const off = busy === key
        const fix = (how: 'hand' | 'skip', done: string) => () => void act(key, () => unblock(w, how), done)
        return (
          <JobRow
            key={key}
            text={seen ? w.text : 'A to-do in a locked note'}
            note={w.note ?? SAYS[kind]}
            strongNote
            title={waits(items)}
            onOpen={() => onOpen(w)}
            pill={<span className="ai-pill question">Holds up {items.length}</span>}
            meta={
              <>
                <span>{PILL[kind]}</span>
                <span>{waits(items)}</span>
                {w.title && <span className="wjob-where">{w.title}</span>}
              </>
            }
            foot={
              <>
                {kind === 'question' && (
                  <button className="main" onClick={() => onOpen(w)}>
                    <MessageCircle size={14} /> Answer
                  </button>
                )}
                {seen && kind === 'question' && (
                  <button disabled={off} onClick={() => void act(key, () => markDone(w, 'done'))} title="Nothing to answer: checks it off, and what waits for it goes on">
                    <Check size={14} /> Mark done
                  </button>
                )}
                {seen && (kind === 'todo' || kind === 'dropped') && (
                  <>
                    <button className="main" disabled={off} onClick={fix('hand', 'Ready for AI')} title="Mark it Ready for AI: what waits for it goes on once it’s done">
                      <Bot size={14} /> {kind === 'dropped' ? 'Hand to AI again' : 'Hand to AI'}
                    </button>
                    <button disabled={off} onClick={() => void act(key, () => markDone(w))} title="Already finished? This checks it off in its note">
                      <Check size={14} /> Mark done
                    </button>
                  </>
                )}
                <button disabled={off} onClick={fix('skip', 'Nothing waits for it any more')} title="Leave it as it is: what waits for it goes on without it">
                  <FastForward size={14} /> Don’t wait
                </button>
              </>
            }
          />
        )
      })}
    </ul>
  )
}
