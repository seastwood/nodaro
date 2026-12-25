import { holdCaretScroll } from '../lib/keyboard'

export type End = 'top' | 'bottom'

/** This close to the bottom counts as being there. */
const NEAR = 40

const room = (el: HTMLElement) => el.scrollHeight - el.clientHeight
/** Where the ⋯ menu's jump goes from here: down, or back up once you're at the bottom. None in a note under two screens long. */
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
  holdCaretScroll()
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
export const noteInUse = () => usable(lastUsed)
const usable = (el: HTMLElement | null) => (el?.isConnected && el.clientHeight ? el : null)

/** Scroll the note you're in (`open`, the open one, when you haven't been in either). */
export function jumpInUse(open: HTMLElement | null, end: End) {
  const el = usable(lastUsed) ?? open
  // (under a book: it stays where you left it)
  if (el && !el.closest('.editor.reading')) jumpTo(el, end)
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

/** Page Up / Page Down are something else's: typing, a menu, a window, the chat or the workspace. */
export function pageKeyTaken() {
  if (keysTaken() || document.querySelector('.menu')) return true
  return Boolean(document.activeElement?.closest('.side-note, .ask-chat, [role="menu"], [role="listbox"], [role="slider"], iframe'))
}
const apple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)

/**
 * Page Up / Page Down: which way, if the note should scroll. When you're not typing the browser has
 * nothing to scroll (the page itself doesn't). In the note's own text the browser does it, except on
 * Apple devices, where it isn't reliable: there the note scrolls and the cursor stays, as in Notes.
 */
export function pageKey(e: KeyboardEvent): 1 | -1 | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented) return null
  const way = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : null
  if (!way) return null
  const at = document.activeElement
  if (apple && at?.closest('.editor-scroll') && (at as HTMLElement).isContentEditable && !document.querySelector('.dialog-backdrop, .menu')) return way
  return pageKeyTaken() ? null : way
}

let going: { el: HTMLElement; to: number; at: number } | null = null
/** One screen up or down in the note you're in (`open`: the open one), a little of the last one staying in sight. */
export function pageInUse(open: HTMLElement | null, way: 1 | -1, held = false): boolean {
  const typing = document.activeElement?.closest<HTMLElement>('.editor-scroll')
  const el = usable(typing ?? null) ?? usable(lastUsed) ?? open
  if (!el || el.closest('.editor.reading')) return false
  // pressed again on the way: from where it was going
  const from = going?.el === el && performance.now() - going.at < 400 ? going.to : el.scrollTop
  const to = Math.max(0, Math.min(room(el), from + way * el.clientHeight * 0.88))
  going = { el, to, at: performance.now() }
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  holdCaretScroll()
  el.scrollTo({ top: to, behavior: held || still ? 'instant' : 'smooth' })
  return true
}
