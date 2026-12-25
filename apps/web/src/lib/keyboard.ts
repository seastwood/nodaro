import { useEffect, useState } from 'react'
import { Store, useStore } from './store'

/** Is the on-screen keyboard showing (set from the visible area's size in main.tsx)? */
export const keyboard = new Store<{ open: boolean }>({ open: false })
export const useKeyboardOpen = () => useStore(keyboard, (s) => s.open)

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
  hideKeyboardIfTyping()
  if (!keyboard.get().open) return Promise.resolve()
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
      timer = setTimeout(() => {
        none = !keyboard.get().open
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
