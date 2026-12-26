import { keyboardUp } from './keyboard'

/**
 * Selecting text doesn't bring up the keyboard
 * ============================================
 *
 * A long press on a note's text, with the keyboard away: iOS selects the word, gives the note the cursor, and the keyboard
 * comes up under the finger that's still selecting. The note then has to end above that finger, and iOS scrolls it on
 * and on towards it, selecting all the way to the note's end. Waiting for the finger to be lifted doesn't do: iOS doesn't
 * always say so (one on a selection's handle, above all).
 *
 * So a finger that comes down on the text says the note wants no keyboard (inputmode="none"), and only a tap takes that
 * back, before iOS gives the note the cursor. What's selected by a long press stays without a keyboard, and its handles
 * can be dragged over the whole screen, until you tap in the text, or nothing is selected any more (it was cut).
 */

/** a finger down for longer than this isn't a tap (iOS takes it for a long press at half a second) */
const TAP = 450
/** …nor is one that moves further than this */
const STILL = 10

export function selectWithoutKeyboard() {
  const touch = matchMedia('(pointer: coarse)')
  let note: HTMLElement | null = null
  let was: string | null = null
  /** the finger on the text; `handle`: text was selected already, so it may be on a handle, and iOS may never say it's lifted */
  let down: { at: number; x: number; y: number; handle: boolean } | null = null
  const held = () => !!down && !down.handle
  /** when a note last got the cursor */
  let focused = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const allow = () => {
    clearTimeout(timer)
    if (!note) return
    if (was === null) note.removeAttribute('inputmode')
    else note.setAttribute('inputmode', was)
    note = null
  }
  const selected = () => !(window.getSelection()?.isCollapsed ?? true)
  /** once nothing is selected (a moment later: a selection can be made anew) */
  const allowSoon = () => {
    clearTimeout(timer)
    timer = setTimeout(() => !held() && !selected() && allow(), 300)
  }

  /** The keyboard may be there, or on its way, without the app knowing: just after a tap, or an iPad's floating one. */
  const maybeUp = (el: HTMLElement) =>
    keyboardUp() || (el === document.activeElement && el !== note && (Date.now() - focused < 1000 || Math.min(screen.width, screen.height) >= 700))

  const quietly = { capture: true, passive: true }
  const lifted = (e: Event) => {
    const t = (e as TouchEvent).changedTouches[0]
    const tapped = down && t && Date.now() - down.at < TAP && Math.hypot(t.clientX - down.x, t.clientY - down.y) < STILL
    down = null
    if (tapped) allow()
    else if (note) allowSoon()
  }
  document.addEventListener(
    'touchstart',
    (e) => {
      const t = e.touches[0]
      down = null
      // (elsewhere – the toolbar, a checkbox: what's selected stays, and so does the keyboard. Another text box takes the cursor from the note)
      const on = e.target instanceof Element && !e.target.closest('textarea, input') ? e.target.closest<HTMLElement>('.ProseMirror[contenteditable="true"]') : null
      // (a pencil writes in the text: Scribble)
      if (!on || !t || !touch.matches || (t as Touch & { touchType?: string }).touchType === 'stylus' || maybeUp(on)) return
      if (on !== note) allow()
      clearTimeout(timer)
      down = { at: Date.now(), x: t.clientX, y: t.clientY, handle: selected() }
      // (when what was touched is taken out of the page meanwhile, only that itself hears of the end)
      e.target?.addEventListener('touchend', lifted, { once: true, passive: true })
      if (note) return
      was = on.getAttribute('inputmode')
      note = on
      on.setAttribute('inputmode', 'none')
    },
    quietly,
  )
  document.addEventListener('touchend', lifted, quietly)
  // (iOS can take the finger over to select with it: nothing is selected yet then)
  document.addEventListener('touchcancel', () => ((down = null), note && allowSoon()), quietly)
  document.addEventListener('selectionchange', () => note && !held() && !selected() && allowSoon())
  document.addEventListener('focusin', (e) => e.target instanceof Element && e.target.matches('.ProseMirror') && (focused = Date.now()), true)
  document.addEventListener('focusout', (e) => e.target === note && !held() && allow(), true)
}
