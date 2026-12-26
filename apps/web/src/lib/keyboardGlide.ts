import { holdCaretScroll, keyboard, keyboardSeenSince, keyboardUp, takesTyping } from './keyboard'
import { calm } from './layers'
import { holdRoom, roomOf, setRoom, trimRoom, trimSoon } from './noteRoom'
import { safeLocalGet, safeLocalSet } from './store'

/**
 * One movement when the keyboard opens
 * ====================================
 *
 * A tap in a text box low on the screen: iOS slides the whole page up to show it, the app puts the
 * page straight again (or its toolbars would be gone), and only then could the note scroll the box
 * into view – the screen moved back and forth, and you lost your place. Here the note glides to where
 * the box will be above the keyboard as soon as it's tapped, and only as far as needed.
 *
 * iOS must find nothing to slide, or its slide and the note's own scrolling add up and the text jumps up and down
 * (measured in the iPhone simulator, with its real keyboard; browsers for testing don't slide):
 * - A text box: iOS decides when it gets the cursor. So it's lifted into view for just that moment, and is back
 *   before anything is drawn. (Scrolling the note there and back isn't enough. Nor can the app give it the cursor
 *   itself, asking not to scroll: the first time after opening the app, no keyboard comes then.)
 * - The note's text: iOS goes by where the cursor was in the first frame drawn after the tap. So the note is nearly
 *   there in that one, and only the rest is a slide; a longer way than that fades in, or it would look like a jump.
 *
 * And the page stands still for up to a quarter of a second just as the keyboard comes, so a glide drawn step by step
 * from here showed two or three of its steps. So a note is scrolled to its new place at once, and what it holds slides
 * there from where it was, as an animation the browser runs by itself, whatever the page is busy with.
 */

const GLIDE = 220
/** a note's slide, and its curve: the keyboard's own */
const SLIDE = 260
const SLIDE_CURVE = 'cubic-bezier(0.38, 0.7, 0.125, 1)'
/** the most of it that can be left to slide for a place in the text (less than ABOVE_KEYBOARD: the cursor is in view from the start) */
const SLIDE_TEXT = 48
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

/**
 * How far something in a scrolling box has moved in it since now. The tap can change the note above what's tapped (a
 * long reply the cursor was in closes): the browser or the editor then scrolls along to keep your place, and a scroll
 * position from before the tap would be somewhere else in the note. (`slid`: how far a slide shows it from its place.)
 */
export function followIn(box: HTMLElement, el: Element | null, slid = () => 0): () => number {
  // (a button that hides itself when tapped has no place either)
  const at = () => (el?.isConnected && el.getClientRects().length ? el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - slid() : null)
  const was = at()
  let moved = 0
  return () => {
    const now = at()
    // (gone, as the note was drawn again: what was known last)
    if (was !== null && now !== null && Math.abs(now - was - moved) >= 1) moved = now - was
    return moved
  }
}

/** The line a tap in the text is for: beside or under the lines, the tap is on what holds them, and it's the nearest. */
export function lineTapped(target: Element, y: number): Element {
  let at = target
  while (/^(DIV|UL|OL|LI)$/.test(at.tagName)) {
    let best: Element | null = null
    let near = Infinity
    for (const c of at.children) {
      const r = c.getBoundingClientRect()
      if (!r.height) continue
      const off = Math.max(r.top - y, y - r.bottom, 0)
      if (off < near) [best, near] = [c, off]
    }
    if (!best) break
    at = best
  }
  return at
}

/**
 * A tap in the text with the keyboard up, so nothing glides: what's tapped stays under your finger when the note
 * changes above it.
 */
function holdTapped(box: HTMLElement, target: Element) {
  const moved = followIn(box, target, slidBy)
  const until = performance.now() + 400
  let was = 0
  let scrolled = box.scrollTop
  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    window.removeEventListener('touchstart', stop, true)
    window.removeEventListener('wheel', stop, true)
  }
  const step = () => {
    const by = moved() - was
    if (by) {
      // (the browser or the editor may have scrolled along already)
      const missing = by - (box.scrollTop - scrolled)
      if (Math.abs(missing) >= 1) box.scrollTop += missing
      was += by
    }
    scrolled = box.scrollTop
    if (performance.now() < until) frame = requestAnimationFrame(step)
    else stop()
  }
  window.addEventListener('touchstart', stop, { capture: true, passive: true })
  window.addEventListener('wheel', stop, { capture: true, passive: true })
  frame = requestAnimationFrame(step)
}

let current: { off: () => number } | null = null
/** A note is on its way still: where things are on the screen isn't where they'll be. */
export const sliding = () => current !== null
/** …but this far from it */
const slidBy = () => current?.off() ?? 0

/**
 * Show what a note holds `by` px from its place, and let it slide back there; `faded`: and fade in.
 * The first frame is put there by hand, and the slide begins with the one after: iOS holds the page up between the
 * two, and a slide already begun would be half over before any of it is seen.
 */
function slideIn(box: HTMLElement, by: number, faded: boolean) {
  const parts = [...box.children].filter((c): c is HTMLElement => c instanceof HTMLElement)
  const were = parts.map((c) => [c.style.transform, c.style.opacity])
  const from = `translateY(${by}px)`
  const dim = 0.5
  let runs: Animation[] = []
  let on = true
  for (const c of parts) {
    c.style.transform = from
    if (faded) c.style.opacity = `${dim}`
  }
  const end = () => {
    if (!on) return
    on = false
    if (current === slide) current = null
    clearTimeout(late)
    parts.forEach((c, i) => ([c.style.transform, c.style.opacity] = were[i]))
    runs.forEach((run) => run.cancel())
  }
  // (no frames are drawn while the app is in the background)
  const late = setTimeout(end, 1000)
  const begin = () => {
    if (!on) return
    runs = parts.map((c) =>
      c.animate(
        [{ transform: from, ...(faded && { opacity: dim }) }, { transform: 'translateY(0)', ...(faded && { opacity: 1 }) }],
        { duration: SLIDE, easing: SLIDE_CURVE, fill: 'forwards' },
      ),
    )
    void Promise.allSettled(runs.map((run) => run.finished)).then(end)
  }
  requestAnimationFrame(() => requestAnimationFrame(begin))
  const slide = {
    /** how far from its place it's shown now */
    off: () => (on && parts[0] ? new DOMMatrix(getComputedStyle(parts[0]).transform).m42 : 0),
    on: () => on,
    end,
  }
  return (current = slide)
}

/** Text boxes in these move or resize as a whole when the keyboard opens. */
const MOVES_WHOLE = '.dialog-backdrop, .menu, .ws-overlay, .ask-chat'

/** Show a box `by` higher until the next frame is drawn: iOS, looking where it is as it gets the cursor, finds it in view. */
function lift(el: HTMLElement, by: number) {
  const was = el.style.transform
  el.style.transform = `translateY(${-by}px)`
  let done = false
  const back = () => {
    if (!done) el.style.transform = was
    done = true
  }
  setTimeout(back)
  requestAnimationFrame(back)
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
    (e) => {
      const t = e.changedTouches[0]
      tap = { at: Date.now(), y: t?.clientY ?? 0, target: e.target }
      const el = document.activeElement
      // (not the end of a scroll)
      if (!t || !down || Math.hypot(t.clientX - down.x, t.clientY - down.y) > 10) return
      if (!(e.target instanceof Element)) return
      const note = e.target.closest<HTMLElement>('.ProseMirror[contenteditable="true"]')
      // (with the cursor in a text box – an AI to-do's – and the keyboard up, the tap brings it to the text: nothing glides then either)
      if (!note || e.target.closest('textarea, input')) return
      if (el !== note && !(keyboardUp() && takesTyping(el))) return
      const box = scrollerOf(note)
      if (box) holdTapped(box, lineTapped(e.target, t.clientY))
    },
    { capture: true, passive: true },
  )
  let down: { x: number; y: number } | null = null
  document.addEventListener(
    'touchstart',
    (e) => (down = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null),
    { capture: true, passive: true },
  )
  keyboard.subscribe(() => keyboard.get().open && setNone(false))

  const onFocus = (e: FocusEvent) => {
    const el = e.target
    if (!touch.matches || none || keyboardUp() || Date.now() - tap.at > 600 || !takesTyping(el)) return
    // these move or resize as a whole when the keyboard opens
    if (el.closest(MOVES_WHOLE)) return
    const box = scrollerOf(el)
    if (!box) return
    const full = window.visualViewport?.height ?? window.innerHeight
    const seenFrom = visibleTop(box) + 12
    const edge = full - expectedKeyboard(window.innerWidth, full)
    const seen = placeOf(el, tap, edge - 8 - seenFrom)
    if (!seen) return
    // (another tap, with the note still on its way: where this will be once it's there)
    const place = { top: seen.top - slidBy(), bottom: seen.bottom - slidBy() }
    stop?.()
    const by = Math.round(scrollNeeded(place.top, place.bottom, seenFrom, lowestAbove(edge, seenFrom, place.bottom - place.top)))
    const began = Date.now()
    placed = began + 1200
    const from = box.scrollTop
    const inText = el.isContentEditable && tap.target instanceof Node && el.contains(tap.target)
    let slide: ReturnType<typeof slideIn> | null = null
    const moved = followIn(box, !inText ? el : tap.target instanceof Element ? lineTapped(tap.target, tap.y) : null, () => slide?.off() ?? 0)
    const to = Math.max(0, from + by)
    // near the note's end there's nothing left to scroll until the app has shrunk above the keyboard: room for it meanwhile
    const missing = to - (box.scrollHeight - box.clientHeight)
    holdRoom(1300)
    if (missing > 0) setRoom(box, roomOf(box) + missing)

    let frame = 0
    let soon: ReturnType<typeof setTimeout> | undefined
    const halt = () => {
      cancelAnimationFrame(frame)
      clearTimeout(soon)
      window.removeEventListener('touchstart', halt, true)
      window.removeEventListener('wheel', halt, true)
    }
    const opened = keyboard.subscribe(() => keyboard.get().open && end())
    const end = () => {
      opened()
      clearTimeout(late)
      if (missing <= 0) return trimSoon(box)
      // no keyboard came: the note stays where it went
      if (!keyboard.get().open) return trimRoom(box)
      // little follows the box: the room between it and the keyboard stays, or it would drop back
      // (and once the keyboard goes, main.tsx keeps the note where it is)
      const place = to + moved()
      const short = Math.min(ABOVE_KEYBOARD, place + box.clientHeight - (box.scrollHeight - roomOf(box)))
      setRoom(box, short)
      if (short > 0) box.scrollTop = place
    }
    const late = setTimeout(() => {
      setNone(!keyboardSeenSince(began))
      end()
    }, 1200)
    stop = () => (halt(), slide?.end(), end())

    holdCaretScroll(SLIDE + 240)
    // (a place in the note's text can't be lifted: the glide gets it there in time)
    if (by && !el.isContentEditable) lift(el, place.top - seenFrom)
    const still = calm()
    window.addEventListener('touchstart', halt, { capture: true, passive: true })
    window.addEventListener('wheel', halt, { capture: true, passive: true })
    // (a list can hold hundreds of rows, and headings that stick: that one is scrolled there step by step)
    const slides = !still && box.matches('.editor-scroll')
    const go = () => {
      cancelAnimationFrame(frame)
      clearTimeout(soon)
      if (slides && by) {
        const seen = from + moved()
        box.scrollTop = to + moved()
        // (as far as it could go)
        const went = box.scrollTop - seen
        const left = inText ? Math.max(-SLIDE_TEXT, Math.min(SLIDE_TEXT, went)) : went
        if (Math.abs(went) >= 1) slide = slideIn(box, left, left !== went)
      }
      const start = performance.now()
      const step = () => {
        const t = Math.min(1, Math.max(0, (performance.now() - start) / (slides ? SLIDE : GLIDE)))
        // (no animations wanted: there at once)
        const along = still || slides ? 1 : 1 - (1 - t) ** 3
        // (nothing to glide: held where it is, should the note change above it. Safari doesn't by itself)
        const at = from + moved() + (to - from) * along
        if (Math.abs(box.scrollTop - at) >= 0.5) box.scrollTop = at
        if (t < 1 || slide?.on()) frame = requestAnimationFrame(step)
        else halt()
      }
      step()
    }
    // (not before the tap has ended: its end would land on whatever is under the finger by then – another hashtag, a picture)
    soon = setTimeout(go)
    frame = requestAnimationFrame(go)
  }
  // (before the boxes' own focus handlers, which ask keyboardPlaced())
  document.addEventListener('focusin', onFocus, true)
}
