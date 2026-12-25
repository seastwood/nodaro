import { holdCaretScroll, keyboard, takesTyping } from './keyboard'
import { calm } from './layers'
import { safeLocalGet, safeLocalSet } from './store'

/**
 * One movement when the keyboard opens
 * ====================================
 *
 * A tap in a text box low on the screen: iOS slides the whole page up to show it, the app puts the
 * page straight again (or its toolbars would be gone), and only then could the note scroll the box
 * into view – the screen moved back and forth, and you lost your place. Here the note glides to where
 * the box will be above the keyboard as soon as it's tapped, together with the keyboard, and only as
 * far as needed. iOS looks at where the box is at the moment it gets the cursor, so for that moment
 * the note is already at its new place: iOS then finds nothing to slide.
 */

const GLIDE = 280
/** room kept between what's typed in and the keyboard (the "hide keyboard" button is there) */
export const ABOVE_KEYBOARD = 72
const HEIGHTS = 'nodaro.keyboardHeights'
const NONE = 'nodaro.noScreenKeyboard'

/** How tall the keyboard was, by the screen's width: known before it opens the next time. */
export function rememberKeyboard(width: number, height: number) {
  const all = safeLocalGet<Record<string, number>>(HEIGHTS, {})
  if (all[width] !== height) safeLocalSet(HEIGHTS, { ...all, [width]: height })
}

export function expectedKeyboard(width: number, height: number): number {
  const known = safeLocalGet<Record<string, number>>(HEIGHTS, {})[width]
  return known > 0 && known < height * 0.8 ? known : Math.round(height * (width > height ? 0.55 : 0.45))
}

/** How far to scroll so that `top`–`bottom` is between `from` and `to`: no further than needed (its top wins). */
export function scrollNeeded(top: number, bottom: number, from: number, to: number): number {
  if (bottom > to) return Math.max(0, Math.min(bottom - to, top - from))
  if (top < from) return Math.max(top - from, bottom - to)
  return 0
}

/**
 * How far down something `height` tall may reach, above a keyboard that starts at `edge`: the usual room is kept
 * between them, but less of it when they wouldn't fit otherwise (a phone on its side).
 */
export const lowestAbove = (edge: number, from: number, height: number) => Math.max(edge - ABOVE_KEYBOARD, Math.min(edge - 8, from + height))

/** The scrolling box around something typed in: in a note the note itself, as a small list in it (a deck's cards) can't scroll it far enough. */
export function scrollerOf(el: HTMLElement): HTMLElement | null {
  const note = el.closest<HTMLElement>('.editor-scroll')
  if (note) return note
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p
  }
  return null
}

/**
 * Where the part of a scrolling box you can really see starts. A bar can lie over the top of a note (its path, the
 * second note's bar): its height is the note's scroll-padding-top. It counts while the path has slid away too, as
 * scrolling up a little brings it back – over what's being typed in.
 */
export function visibleTop(box: HTMLElement): number {
  return box.getBoundingClientRect().top + (parseFloat(getComputedStyle(box).scrollPaddingTop) || 0)
}

/** Where the cursor is, or will be, on the screen (`room`: how much can be seen above the keyboard). */
function placeOf(el: HTMLElement, tap: { y: number; target: EventTarget | null }, room: number): { top: number; bottom: number } | null {
  if (!el.isContentEditable) {
    const r = el.getBoundingClientRect()
    // a box too tall to show whole: the line tapped in it
    return r.height > room && tap.target === el ? { top: tap.y - 20, bottom: tap.y + 20 } : r
  }
  // a note is far taller than the screen: the line tapped (the cursor isn't there yet)
  if (tap.target instanceof Node && el.contains(tap.target)) return { top: tap.y - 20, bottom: tap.y + 20 }
  const sel = window.getSelection()
  if (!sel?.rangeCount || !el.contains(sel.focusNode)) return null
  const r = sel.getRangeAt(0).getClientRects()[0]
  return r?.height ? r : null
}

let placed = 0
/** The box that just got the cursor is being brought into view already: don't scroll to it as well. */
export const keyboardPlaced = () => Date.now() < placed

export function glideWithKeyboard() {
  const touch = matchMedia('(pointer: coarse)')
  let tap: { at: number; y: number; target: EventTarget | null } = { at: 0, y: 0, target: null }
  /** a tap that brought no keyboard (a real one is connected): not again until one is seen */
  let none = safeLocalGet<boolean>(NONE, false)
  const setNone = (v: boolean) => {
    if (none !== v) safeLocalSet(NONE, (none = v))
  }
  let stop: (() => void) | null = null

  document.addEventListener(
    'touchend',
    (e) => (tap = { at: Date.now(), y: e.changedTouches[0]?.clientY ?? 0, target: e.target }),
    { capture: true, passive: true },
  )
  keyboard.subscribe(() => keyboard.get().open && setNone(false))

  const onFocus = (e: FocusEvent) => {
    const el = e.target
    if (!touch.matches || none || keyboard.get().open || Date.now() - tap.at > 600 || !takesTyping(el)) return
    // these move or resize as a whole when the keyboard opens
    if (el.closest('.dialog-backdrop, .menu, .ws-overlay, .ask-chat')) return
    const box = scrollerOf(el)
    if (!box) return
    const full = window.visualViewport?.height ?? window.innerHeight
    const seenFrom = visibleTop(box) + 12
    const edge = full - expectedKeyboard(window.innerWidth, full)
    const place = placeOf(el, tap, edge - 8 - seenFrom)
    if (!place) return
    stop?.()
    const by = Math.round(scrollNeeded(place.top, place.bottom, seenFrom, lowestAbove(edge, seenFrom, place.bottom - place.top)))
    placed = Date.now() + 1200
    const from = box.scrollTop
    const to = Math.max(0, from + by)
    // near the note's end there's nothing left to scroll until the app has shrunk above the keyboard: room for it meanwhile
    const missing = to - (box.scrollHeight - box.clientHeight)
    const padding = box.style.paddingBottom
    if (missing > 0) box.style.paddingBottom = `${parseFloat(getComputedStyle(box).paddingBottom) + missing}px`

    const quiet = (e: Event) => e.target === box && e.stopImmediatePropagation()
    const unquiet = () => window.removeEventListener('scroll', quiet, true)
    let frame = 0
    let soon: ReturnType<typeof setTimeout> | undefined
    const halt = () => {
      cancelAnimationFrame(frame)
      clearTimeout(soon)
      unquiet()
      window.removeEventListener('touchstart', halt, true)
      window.removeEventListener('wheel', halt, true)
    }
    const opened = keyboard.subscribe(() => keyboard.get().open && end())
    const end = () => {
      opened()
      clearTimeout(late)
      if (missing <= 0) return
      box.style.paddingBottom = padding
      // little follows the box: the room between it and the keyboard stays until the keyboard goes, or it would drop back
      const short = keyboard.get().open ? Math.min(ABOVE_KEYBOARD, to + box.clientHeight - box.scrollHeight) : 0
      if (short <= 0) return
      box.style.paddingBottom = `${parseFloat(getComputedStyle(box).paddingBottom) + short}px`
      box.scrollTop = to
      const closed = keyboard.subscribe(() => {
        if (keyboard.get().open) return
        closed()
        box.style.paddingBottom = padding
      })
    }
    const late = setTimeout(() => {
      setNone(!keyboard.get().open)
      end()
    }, 1200)
    stop = () => (halt(), end())
    if (to === from) return

    holdCaretScroll(GLIDE + 120)
    // where iOS looks… (not for a tap in the note's text: the end of that tap would land on whatever is
    // under the finger by then – another hashtag, a picture)
    const peek = !(el.isContentEditable && tap.target instanceof Node && el.contains(tap.target))
    if (peek) box.scrollTop = to
    if (calm()) return void (peek || (soon = setTimeout(() => (box.scrollTop = to), 50)))
    window.addEventListener('touchstart', halt, { capture: true, passive: true })
    window.addEventListener('wheel', halt, { capture: true, passive: true })
    // …and back before it's drawn, to glide there (what follows the scrolling, like the bar with the note's path, isn't told)
    window.addEventListener('scroll', quiet, true)
    const go = () => {
      unquiet()
      cancelAnimationFrame(frame)
      clearTimeout(soon)
      if (peek) box.scrollTop = from
      const start = performance.now()
      const step = () => {
        const t = Math.min(1, Math.max(0, (performance.now() - start) / GLIDE))
        box.scrollTop = from + (to - from) * (t * t * (3 - 2 * t))
        if (t < 1) frame = requestAnimationFrame(step)
        else halt()
      }
      frame = requestAnimationFrame(step)
    }
    soon = setTimeout(go)
    frame = requestAnimationFrame(go)
  }
  // (before the boxes' own focus handlers, which ask keyboardPlaced())
  document.addEventListener('focusin', onFocus, true)
}
