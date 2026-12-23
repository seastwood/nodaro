import { useEffect, useState, type RefObject } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useKeyboardOpen } from '../lib/keyboard'

export type End = 'top' | 'bottom'

/** This close to the bottom counts as being there. */
const NEAR = 40

const room = (el: HTMLElement) => el.scrollHeight - el.clientHeight
/** Where the button goes from here: down, or back up once you're at the bottom. None in a note under two screens long. */
export function jumpFrom(el: HTMLElement): End | null {
  if (!el.clientHeight || room(el) < el.clientHeight) return null
  return el.scrollTop >= room(el) - NEAR ? 'top' : 'bottom'
}

/**
 * Scroll a note all the way. Glides when it's near, goes straight there when it's far. A long note
 * can still grow on the way down (pictures and drawings load as they come into view), so it keeps
 * going until it's really at the end – unless you scroll, tap or type meanwhile.
 */
export function jumpTo(el: HTMLElement, end: End) {
  const target = () => (end === 'top' ? 0 : room(el))
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const far = Math.abs(target() - el.scrollTop) > el.clientHeight * 6
  el.scrollTo({ top: target(), behavior: still || far ? 'instant' : 'smooth' })

  const until = performance.now() + 2000
  let last = -1
  let resting = 0
  let frame = 0
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
  const stop = () => {
    cancelAnimationFrame(frame)
    events.forEach((e) => window.removeEventListener(e, stop, true))
  }
  const check = () => {
    if (!el.isConnected || performance.now() > until) return stop()
    resting = el.scrollTop === last ? resting + 1 : 0
    last = el.scrollTop
    // (a few frames at rest: the glide is over, not just starting)
    if (resting > 8 && Math.abs(target() - el.scrollTop) > 1) el.scrollTop = target()
    frame = requestAnimationFrame(check)
  }
  events.forEach((e) => window.addEventListener(e, stop, { capture: true, passive: true }))
  frame = requestAnimationFrame(check)
}

/** The note last clicked or typed in: with two side by side, the one the shortcuts scroll. */
let lastUsed: HTMLElement | null = null
export const setNoteInUse = (el: HTMLElement | null) => {
  lastUsed = el
}
const usable = (el: HTMLElement | null) => (el?.isConnected && el.clientHeight ? el : null)

/** Scroll the note you're in (`open`, the open one, when you haven't been in either). */
export function jumpInUse(open: HTMLElement | null, end: End) {
  const el = usable(lastUsed) ?? open
  if (el) jumpTo(el, end)
}

/** Typing somewhere (⌘↑ and ⌘↓ move the cursor there), or in a window or the workspace. */
function keysTaken() {
  const el = document.activeElement as HTMLElement | null
  if (document.querySelector('.dialog-backdrop')) return true
  return Boolean(el && (el.isContentEditable || el.closest('input, textarea, select, [contenteditable="true"], .ws-overlay')))
}

/** ⌘↓ / ⌘↑ (Ctrl elsewhere): the way a key goes, if it's one of them. */
export function jumpKey(e: KeyboardEvent): End | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.defaultPrevented || keysTaken()) return null
  return e.key === 'ArrowDown' ? 'bottom' : e.key === 'ArrowUp' ? 'top' : null
}

/** A long note's round button: to the bottom, or back to the top when you're there. */
export function NoteJump({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const [to, setTo] = useState<End | null>(null)
  const typing = useKeyboardOpen()
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const update = () => setTo(jumpFrom(el))
    update()
    el.addEventListener('scroll', update, { passive: true })
    // the note grows and shrinks as it's written, and with the window
    const sizes = new ResizeObserver(update)
    sizes.observe(el)
    for (const c of el.children) sizes.observe(c)
    return () => {
      el.removeEventListener('scroll', update)
      sizes.disconnect()
    }
  }, [scroller])
  if (!to || typing) return null
  const label = to === 'top' ? 'Back to the top' : 'Go to the bottom'
  const Icon = to === 'top' ? ArrowUp : ArrowDown
  return (
    <button
      className="note-jump"
      // keep the cursor where it is
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => scroller.current && jumpTo(scroller.current, to)}
      title={`${label} (${to === 'top' ? '⌘↑' : '⌘↓'})`}
      aria-label={label}
    >
      <Icon size={20} />
    </button>
  )
}
