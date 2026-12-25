import { caretScrollHeld, keyboard, takesTyping } from './keyboard'
import { visibleTop } from './keyboardGlide'

/**
 * Your place is held while the keyboard goes
 * ==========================================
 *
 * main.tsx gives the app its full height back without moving the note (lib/noteRoom.ts). But other things can still move
 * it just then: iOS scrolling it by itself, or something above that changes size. So what you were typing in is
 * watched for a moment, and put back in the same frame if it moved – whatever moved it. It ends as soon as you touch,
 * scroll or type, or when the app goes somewhere on purpose (a link's to-do, the note's end): code that scrolls a note
 * there says so with holdCaretScroll().
 */

/**
 * How far the page is slid up, out of what the browser says. It can only be slid by what the keyboard covers: iOS can go on
 * saying it's slid after the keyboard has gone, and following that pushed the whole app down until it said otherwise.
 */
export const pageSlid = (said: number, height: number, full: number) => Math.max(0, Math.round(Math.min(said, full - height)))

/** the keyboard is gone within half a second; what follows from it (bars coming back, a sent message) a little later */
const HOLD = 1200
/** a flick goes on after the keyboard is closed: this many frames at rest mean it's over */
const RESTING = 5

/** How far to scroll to bring what was at `was` back, now it's at `now` (null: it has no place any more). */
export const putBack = (was: number, now: number | null) => (now === null || Math.abs(now - was) < 1 ? 0 : now - was)

const LINES = 'p, h1, h2, h3, h4, h5, h6, pre, textarea, input, td, th'

/** What to hold: the box or line typed in when it's in sight, else the line in the middle of what you see. */
export function heldPart(el: HTMLElement, box: HTMLElement): Element | null {
  const b = box.getBoundingClientRect()
  const from = visibleTop(box)
  const inSight = (e: Element | null | undefined) => {
    const r = e?.getBoundingClientRect()
    return !!r && r.height > 0 && r.bottom > from && r.top < b.bottom
  }
  // (a to-do's box: with all of its row, as the box itself can fold away once it's left empty)
  let typed: Element | null = el.closest('.ai-chat') ?? el
  if (el.isContentEditable) {
    const at = window.getSelection()?.focusNode
    const near = at instanceof Element ? at : at?.parentElement
    typed = near && near !== el && el.contains(near) ? near.closest(LINES) : null
  }
  if (typed && inSight(typed)) return typed
  const seen = document.elementFromPoint(b.left + b.width / 2, (from + b.bottom) / 2)?.closest(LINES)
  return seen && box.contains(seen) ? seen : null
}

export function holdAsKeyboardGoes() {
  const touch = matchMedia('(pointer: coarse)')
  let stop: (() => void) | null = null
  let scrolled = 0
  const quietly = { capture: true, passive: true }
  document.addEventListener('scroll', () => (scrolled = performance.now()), quietly)

  document.addEventListener(
    'focusout',
    (e) => {
      const el = e.target
      stop?.()
      if (!touch.matches || !keyboard.get().open || !takesTyping(el)) return
      const box = el.closest<HTMLElement>('.editor-scroll')
      const part = box && heldPart(el, box)
      if (!box || !part) return
      // (a to-do's box is made anew when its message is sent: the new one, then)
      const id = part.matches('.ai-chat') ? (part as HTMLElement).dataset.aiId : undefined
      // where it is in the note's own frame: the whole app can be on its way too, following the page iOS had slid
      const at = () => {
        const now = part.isConnected || !id ? part : box.querySelector(`.ai-chat[data-ai-id="${CSS.escape(id)}"]`)
        return now?.isConnected && now.getClientRects().length ? now.getBoundingClientRect().top - box.getBoundingClientRect().top : null
      }
      let was = at()
      if (was === null) return
      let resting = performance.now() - scrolled < 120 ? 0 : RESTING
      let last = box.scrollTop
      const until = performance.now() + HOLD
      let frame = 0
      const events = ['touchstart', 'pointerdown', 'wheel', 'keydown'] as const
      const end = () => {
        cancelAnimationFrame(frame)
        events.forEach((n) => window.removeEventListener(n, end, true))
        window.removeEventListener('focusin', typing, true)
        stop = null
      }
      // (on to another box; a button that gets the focus changes nothing)
      const typing = (f: FocusEvent) => takesTyping(f.target) && end()
      const step = () => {
        if (!box.isConnected || performance.now() > until || caretScrollHeld()) return end()
        const now = at()
        if (resting < RESTING) {
          // still gliding from your flick: that's yours, and where it ends is the place to hold
          resting = Math.abs(box.scrollTop - last) < 0.5 ? resting + 1 : 0
          was = now ?? was
        } else {
          const by = putBack(was!, now)
          if (by) box.scrollTop += by
        }
        last = box.scrollTop
        frame = requestAnimationFrame(step)
      }
      stop = end
      events.forEach((n) => window.addEventListener(n, end, quietly))
      window.addEventListener('focusin', typing, true)
      frame = requestAnimationFrame(step)
    },
    true,
  )
}
