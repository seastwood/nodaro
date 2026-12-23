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

/** Close it only when something is being typed in, so a selection elsewhere is left alone. */
export function hideKeyboardIfTyping() {
  const el = document.activeElement as HTMLElement | null
  if (el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) hideKeyboard()
}
