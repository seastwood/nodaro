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
