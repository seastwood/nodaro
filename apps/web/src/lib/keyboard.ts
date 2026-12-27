import { useEffect, useState } from 'react'
import { Store, useStore } from './store'

/** Is the on-screen keyboard showing (set from the visible area's size in main.tsx)? */
export const keyboard = new Store<{ open: boolean }>({ open: false })
export const useKeyboardOpen = () => useStore(keyboard, (s) => s.open)

let arriving = false
/** iOS has said the keyboard is coming, but the app only makes room for it (and `open` is only true) once it's there (main.tsx) */
export const setKeyboardArriving = (v: boolean) => {
  arriving = v
  if (v) seen = Date.now()
}
let seen = 0
/** Has it come up, or begun to, since then? (It can be put away again before it's there.) */
export const keyboardSeenSince = (at: number) => keyboard.get().open || seen >= at
/** Is it up, or on its way up? */
export const keyboardUp = () => arriving || keyboard.get().open

let fingers = 0
/** when the text selected last changed */
let selectedAt = 0
/**
 * The finger that's down may be on a selection's handle: it came down with text selected, and hasn't moved as far as the
 * page knows. iOS tells the page that such a finger came down, but not that it moves or is lifted: waiting for that, the
 * app would never make room for the keyboard. So it's taken to be lifted once the selection has rested for a while.
 * (A long press on a note's text brings up no keyboard: lib/quietSelect.ts. This is for text boxes, a double tap, and
 * text selected with the keyboard up.)
 */
let onHandle = false
let touchedAt = 0
const HANDLE_RESTS = 1500
/** Is a finger on the screen? (One on a selection's handle doesn't count: see above.) */
export const fingerDown = () => fingers > 0 && !onHandle
/** Is text selected: in the note, or in the text box being typed in? */
function textSelected(): boolean {
  const el = document.activeElement
  if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && takesTyping(el))) return el.selectionStart !== el.selectionEnd
  return !(window.getSelection()?.isCollapsed ?? true)
}
/** Is text being selected: with the finger that's down (a long press, then dragged), or by a handle, as the selection has just changed? */
export const selecting = () => {
  const now = Date.now()
  const busy = fingerDown() || now - selectedAt < 400 || (onHandle && now - Math.max(selectedAt, touchedAt) < HANDLE_RESTS)
  return busy && textSelected()
}
/** Keeps count of the fingers on the screen, and of when the selection changes; called once, as the app starts. */
export function watchFingers() {
  const count = (e: Event) => {
    fingers = (e as TouchEvent).touches.length
    onHandle = false
  }
  const ends = ['touchend', 'touchcancel'] as const
  const quietly = { capture: true, passive: true }
  window.addEventListener(
    'touchstart',
    (e) => {
      count(e)
      onHandle = textSelected()
      touchedAt = Date.now()
      // (when what was touched is taken out of the page meanwhile, only that itself hears of the end)
      ends.forEach((n) => e.target?.addEventListener(n, count, { once: true, passive: true }))
    },
    quietly,
  )
  ends.forEach((n) => window.addEventListener(n, count, quietly))
  // (a finger whose moves are told isn't on a handle, and its end will be told too)
  window.addEventListener('touchmove', () => (onHandle = false), quietly)
  document.addEventListener('selectionchange', () => (selectedAt = Date.now()))
}

/** The box being typed in, when it has a next one to go to (a tracker's numbers): the number pad has no Enter. */
export const keyboardNext = new Store<{ from: HTMLElement | null; next: (() => void) | null }>({ from: null, next: null })

/** Close the on-screen keyboard: take focus away from whatever is being typed in. */
export function hideKeyboard() {
  const el = document.activeElement as HTMLElement | null
  el?.blur()
  window.getSelection()?.removeAllRanges()
}

/** Close the keyboard, and wait until it's gone (the app is its full height again; at most half a second). */
export function closeKeyboard(): Promise<void> {
  const up = keyboardUp()
  hideKeyboardIfTyping()
  if (!up) return Promise.resolve()
  return new Promise((done) => {
    const end = () => {
      stop()
      clearTimeout(late)
      done()
    }
    const stop = keyboard.subscribe(() => !keyboard.get().open && end())
    const late = setTimeout(end, 500)
  })
}

let caretHeld = 0
/** The note is being scrolled to something (a link's to-do): don't scroll it back to the cursor meanwhile. */
export const holdCaretScroll = (ms = 1200) => void (caretHeld = Date.now() + ms)
/** …for this much longer (ms; 0: not held) */
export const caretScrollHeld = () => Math.max(0, caretHeld - Date.now())

/** Close it only when something is being typed in, so a selection elsewhere is left alone. */
export function hideKeyboardIfTyping() {
  const el = document.activeElement as HTMLElement | null
  if (el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) hideKeyboard()
}

/**
 * A finger or the Pencil tapping `el` (a drawing in a note) doesn't put the cursor in the note's text, which would
 * open the on-screen keyboard. Listens on the element itself: the editor hears a press before React does, and leaves
 * a prevented one alone. The click still comes, and a mouse works as before.
 */
export function keepKeyboardDown(el: HTMLElement, when: () => boolean = () => true) {
  let mouse = false
  const down = (e: PointerEvent) => void (mouse = e.pointerType === 'mouse')
  const press = (e: MouseEvent) => {
    const box = (e.target as Element).closest('input, textarea, select, [contenteditable="true"]')
    // (the note's own text is editable too, but it's round the element, not in it)
    if (mouse || !when() || (box && el.contains(box))) return
    e.preventDefault()
  }
  el.addEventListener('pointerdown', down, true)
  el.addEventListener('mousedown', press)
  return () => {
    el.removeEventListener('pointerdown', down, true)
    el.removeEventListener('mousedown', press)
  }
}

/** Would typing here bring up the on-screen keyboard? */
export function takesTyping(el: EventTarget | null): el is HTMLElement {
  if (!(el instanceof HTMLElement) || el.inputMode === 'none') return false
  if (el instanceof HTMLTextAreaElement) return !el.readOnly
  if (el instanceof HTMLInputElement) return !el.readOnly && /^(text|search|email|url|password|tel|number)$/.test(el.type)
  return el.isContentEditable
}

/**
 * True from the tap into a text box until the keyboard is up. `keyboard.open` is only known once the
 * visible area has shrunk, by which time a bar at the bottom has already shown above the keyboard.
 * Focus that didn't come from a tap brings no keyboard on iOS, so it doesn't count; and after a tap
 * that brought none (a hardware keyboard), taps don't count until a keyboard is seen again.
 */
export function useKeyboardComing(): boolean {
  const [coming, setComing] = useState(false)
  useEffect(() => {
    const touch = matchMedia('(pointer: coarse)')
    let timer: ReturnType<typeof setTimeout> | undefined
    let tapped = 0
    let none = false
    const stop = () => {
      clearTimeout(timer)
      setComing(false)
    }
    const expect = () => {
      if (!touch.matches || none || keyboard.get().open) return
      clearTimeout(timer)
      setComing(true)
      const from = Date.now()
      timer = setTimeout(() => {
        none = !keyboardSeenSince(from)
        setComing(false)
      }, 1200)
    }
    const onTouchEnd = () => (tapped = Date.now())
    const onFocus = (e: FocusEvent) => Date.now() - tapped < 600 && takesTyping(e.target) && expect()
    // a tap in the box that already has the cursor brings a put-away keyboard back
    const onClick = (e: MouseEvent) => {
      tapped = Date.now()
      const el = document.activeElement
      if (takesTyping(el) && takesTyping(e.target) && el.contains(e.target)) expect()
    }
    const unsubscribe = keyboard.subscribe(() => keyboard.get().open && (none = false))
    document.addEventListener('touchend', onTouchEnd, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', stop)
    return () => {
      clearTimeout(timer)
      unsubscribe()
      document.removeEventListener('touchend', onTouchEnd, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', stop)
    }
  }, [])
  return coming
}
