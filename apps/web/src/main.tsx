// first: moves what was saved under the app's old name (Reconnotes) before anything reads it
import './lib/legacyStorage'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { syncScribbleSetting } from './lib/deviceOcr'
import { handleConnectHash } from './lib/connectLink'
import { startOfflineFolders } from './lib/offline'
import { startJobs } from './lib/jobs'
import { caretScrollHeld, fingerDown, keyboard, keyboardUp, selecting, setKeyboardArriving, takesTyping, watchFingers } from './lib/keyboard'
import { glideWithKeyboard, keyboardPlaced, lowestAbove, rememberKeyboard, scrollerOf, scrollNeeded, sliding, visibleTop } from './lib/keyboardGlide'
import { holdAsKeyboardGoes, pageSlid } from './lib/keyboardHold'
import { giveUpRoom, keepPlace } from './lib/noteRoom'
import { selectWithoutKeyboard } from './lib/quietSelect'
import { startIcloudBackup } from './lib/icloudBackup'
import { startSecureConnect } from './lib/secureConnect'
import './theme.css'
import './styles/index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

syncScribbleSetting()
handleConnectHash()
startOfflineFolders()
startJobs()
startIcloudBackup()
startSecureConnect()
watchFingers()
selectWithoutKeyboard()
pinToViewport()
stopSidewaysScroll()
glideWithKeyboard()
holdAsKeyboardGoes()
keepCaretAboveKeyboard()
keepStorage()

/**
 * Moving the cursor in a field (e.g. dragging on the space bar) makes iOS
 * scroll whatever is around the field to keep the cursor in view – even
 * panels that are never meant to scroll sideways, which then stay shifted.
 * Put those straight back.
 */
function stopSidewaysScroll() {
  document.addEventListener(
    'scroll',
    (e) => {
      const el = e.target
      if (el === document || el === document.documentElement || el === document.body) {
        if (window.scrollX) window.scrollTo(0, window.scrollY)
        return
      }
      if (!(el instanceof HTMLElement) || !el.scrollLeft) return
      // a text field scrolls its own text to the cursor: leave that be
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return
      const x = getComputedStyle(el).overflowX
      if (x !== 'auto' && x !== 'scroll') el.scrollLeft = 0
    },
    { capture: true, passive: true },
  )
}

/**
 * Keep the app exactly the size of the visible area: when the on-screen
 * keyboard opens, the app shrinks above it (the note scrolls inside) instead
 * of iOS sliding the whole page – and the toolbars – up out of view.
 */
function pinToViewport() {
  const vv = window.visualViewport
  /** the tallest the visible area has been at this width (keyboard closed) */
  const full = new Map<number, number>()
  const touch = matchMedia('(pointer: coarse)')
  let height = 0
  let width = 0
  /** how far iOS has slid the page up */
  const slid = () => (vv ? pageSlid(vv.offsetTop, vv.height, Math.max(full.get(window.innerWidth) ?? 0, window.innerHeight)) : 0)
  let frame = 0
  /** set only what changed: every change lays the whole app out again */
  const setVar = (name: string, px: number) => {
    const v = `${px}px`
    const { style } = document.documentElement
    if (style.getPropertyValue(name) !== v) style.setProperty(name, v)
  }
  /**
   * The keyboard sliding in or out can report several heights on the way: the app takes the last one, once
   * it stays the same for a few frames (or after 300 ms), so it's laid out once instead of jumping along.
   * With a note being brought into view (lib/keyboardGlide.ts), not before the keyboard has arrived: iOS says how
   * tall it is as it starts to come, and an app that ends there already leaves an empty band until it's up.
   */
  const settle = () => {
    if (frame || !vv) return
    const since = performance.now()
    let last = vv.height
    let same = 0
    const arriving = vv.height < height && keyboardPlaced() && document.activeElement?.closest('.editor-scroll') ? ARRIVES : 0
    setKeyboardArriving(arriving > 0)
    const look = () => {
      // text being selected: the app keeps its height until the finger is lifted. Ending above the keyboard, the note
      // would end above the finger too, and iOS scrolls it on and on towards that, selecting all the way to its end
      if (vv.height < height && width === window.innerWidth && selecting()) {
        setKeyboardArriving(true)
        return void (frame = requestAnimationFrame(look))
      }
      same = vv.height === last ? same + 1 : 0
      last = vv.height
      const gone = performance.now() - since
      if ((gone < arriving && vv.height < height) || (same < 3 && gone < 300)) return void (frame = requestAnimationFrame(look))
      frame = 0
      apply()
    }
    frame = requestAnimationFrame(look)
  }
  /** how long the keyboard takes to come up, from when iOS says how tall it is */
  const ARRIVES = 320
  /** how tall the visible area was with no keyboard, by width */
  const closed = new Map<number, number>()
  /** the last box typed in */
  let typedIn: HTMLElement | null = null
  /** the app's height; the notes stay where they are when it grows as the keyboard goes */
  const setHeight = (px: number) => {
    const set = () => setVar('--app-height', px)
    const boxes = new Set(document.querySelectorAll<HTMLElement>('.editor-scroll'))
    // (turned on its side: all is laid out anew)
    if (width !== window.innerWidth) giveUpRoom(boxes, Infinity, set)
    else if (px < height) giveUpRoom(boxes, height - px, set)
    else if (!keyboard.get().open || px === height) set()
    else {
      const list = typedIn?.isConnected && !typedIn.closest('.dialog-backdrop, .menu, .ws-overlay, .ask-chat') ? scrollerOf(typedIn) : null
      if (list) boxes.add(list)
      keepPlace(boxes, set)
    }
    height = px
  }
  /**
   * The keyboard is going (the box typed in lost the cursor). iOS says so only once it's gone: until then the app
   * would end where the keyboard was, and if iOS had slid the page up, the text would ride down with it and then jump
   * back. So the app is its full height at once, behind the keyboard, and moves up as the page slides down.
   */
  let closing = 0
  let closingTimer: ReturnType<typeof setTimeout> | undefined
  const startClosing = () => {
    const tall = closed.get(window.innerWidth)
    if (closing || !vv || !tall || !touch.matches || !keyboardUp() || Math.abs(vv.scale - 1) >= 0.01 || vv.height >= tall - 1) return changed()
    cancelAnimationFrame(frame)
    frame = 0
    closing = Date.now()
    setKeyboardArriving(false)
    const { classList } = document.documentElement
    classList.add('keyboard-closing')
    setHeight(tall)
    setVar('--app-top', 0)
    classList.remove('keyboard-open')
    keyboard.set({ open: false })
    const look = () => {
      // (still there after a second: it isn't going after all)
      if (vv.height < tall - 1 && Date.now() - closing < 1000) closingTimer = setTimeout(look, 100)
      else endClosing()
    }
    closingTimer = setTimeout(look, 400)
  }
  const endClosing = () => {
    if (!closing) return
    clearTimeout(closingTimer)
    closing = 0
    document.documentElement.classList.remove('keyboard-closing')
    apply()
  }
  const changed = () => {
    // (turned on its side meanwhile: another height)
    if (closing) return width !== window.innerWidth ? endClosing() : undefined
    const keyboardMoves = vv && touch.matches && width === window.innerWidth && Math.abs(vv.scale - 1) < 0.01 && Math.round(vv.height) !== height
    if (!keyboardMoves) return apply()
    // (where the visible area is, at once: or the toolbars would slide out of view meanwhile)
    setVar('--app-top', slid())
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0)
    settle()
  }
  const apply = () => {
    if (closing) return
    setKeyboardArriving(false)
    // not while pinch-zoomed: then the visible area is smaller on purpose
    if (vv && Math.abs(vv.scale - 1) < 0.01) {
      setHeight(Math.round(vv.height))
      width = window.innerWidth
      // iOS may also slide the visible area down the page as the keyboard
      // opens (and leave it there): keep the app on the visible area
      setVar('--app-top', slid())
      // the keyboard covers the home-indicator area, so bottom toolbars
      // shouldn't keep their safe-area gap above it
      const tallest = Math.max(full.get(window.innerWidth) ?? 0, vv.height, window.innerHeight)
      full.set(window.innerWidth, tallest)
      const open = tallest - vv.height > 150
      document.documentElement.classList.toggle('keyboard-open', open)
      if (open) rememberKeyboard(width, Math.round(tallest - vv.height))
      // (with a box being typed in, it may be on its way)
      else if (!takesTyping(document.activeElement)) closed.set(width, height)
      if (keyboard.get().open !== open) keyboard.set({ open })
    }
    if (window.scrollX || window.scrollY || (vv?.offsetTop && !keyboard.get().open && Math.abs(vv.scale - 1) < 0.01)) window.scrollTo(0, 0)
  }
  vv?.addEventListener('resize', changed)
  vv?.addEventListener('scroll', changed)
  window.addEventListener('scroll', changed, { passive: true })
  window.addEventListener('orientationchange', () => setTimeout(apply, 300))
  // iOS also scrolls the app's fixed frames (which have no scroll bar, so
  // they could never be scrolled back) to show a focused text box: undo it
  document.addEventListener(
    'scroll',
    (e) => {
      const el = e.target
      if (!(el instanceof HTMLElement) || !el.scrollTop) return
      const y = getComputedStyle(el).overflowY
      if (y === 'hidden' || y === 'clip') el.scrollTop = 0
    },
    { capture: true, passive: true },
  )
  // (a moment later: the end of a tap must not land on something that has moved, and the cursor may just go to another box)
  document.addEventListener('focusout', () =>
    setTimeout(() => {
      const el = document.activeElement
      if (takesTyping(el) || el instanceof HTMLIFrameElement) changed()
      else startClosing()
    }, 50),
  )
  // typing again before it's gone (first of all: lib/keyboardGlide.ts asks whether it's open)
  document.addEventListener(
    'focusin',
    (e) => {
      if (!takesTyping(e.target)) return
      typedIn = e.target
      endClosing()
    },
    true,
  )
  // a text box low in a list ("Add a to-do" under the calendar): once the keyboard is up (and the
  // app has shrunk above it), its list scrolls just enough to show it – if it isn't in view already
  // (lib/keyboardGlide.ts, which brings it there while the keyboard opens)
  /** a smooth scroll of ours is still going until then: another on top of it would overshoot */
  let moving = 0
  const show = (el: HTMLElement) => {
    if (!el.isConnected || document.activeElement !== el) return
    if (sliding() || selecting()) return void setTimeout(() => show(el), 100)
    const r = el.getBoundingClientRect()
    const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight
    const box = scrollerOf(el)
    // (in view: not under the bar over the top of the note either)
    if (r.bottom <= bottom - 8 && r.top >= (box ? visibleTop(box) : 0)) return
    if (!box) return el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const b = box.getBoundingClientRect()
    const from = visibleTop(box) + 12
    const by = scrollNeeded(r.top, r.bottom, from, lowestAbove(Math.min(b.bottom, bottom), from, r.height))
    if (!by) return
    moving = Date.now() + 350
    box.scrollBy({ top: by, behavior: 'smooth' })
  }
  document.addEventListener('focusin', (e) => {
    const el = e.target
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || el.type === 'checkbox' || el.type === 'date') return
    setTimeout(() => show(el), 350)
    setTimeout(() => show(el), 750)
  })
  // a box in a note that grows as you write: its new line isn't left behind the keyboard
  let grown: ReturnType<typeof setTimeout> | undefined
  document.addEventListener('input', (e) => {
    const el = e.target
    if (!(el instanceof HTMLTextAreaElement) || !keyboard.get().open || !el.closest('.editor-scroll')) return
    clearTimeout(grown)
    grown = setTimeout(() => show(el), Math.max(60, moving - Date.now()))
  })
  apply()
}

/**
 * Typing in a note low on the screen: once the keyboard is up (and the app has shrunk above it),
 * the line being typed on is scrolled up into view. iOS would do it by scrolling the page, which
 * the app undoes (above) – so the note's own scroll area does it instead, here.
 */
function keepCaretAboveKeyboard() {
  const vv = window.visualViewport
  let timer: ReturnType<typeof setTimeout> | undefined
  let settled: ReturnType<typeof setTimeout> | undefined
  /** a smooth scroll of ours is still going until then: another on top of it would overshoot */
  let scrolling = 0
  /** the keyboard has just come up, and you haven't scrolled since: the cursor is brought back from however far */
  let fresh = false
  /** where the last touch began, and whether it (or a wheel) went on to scroll */
  let touchY = 0
  let scrolled = false
  const touch = matchMedia('(pointer: coarse)')
  /** the keyboard has come up, and may cover the text selected; and when the selection last changed */
  let covered = false
  let selected = 0
  /** a selection that hasn't changed for this long is taken to be done (ms) */
  const RESTS = 700
  const scroller = (el: HTMLElement | null): HTMLElement | null => {
    for (let p = el; p; p = p.parentElement) {
      const y = getComputedStyle(p).overflowY
      if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p
    }
    return null
  }
  /**
   * Text being selected: the note stays still. Scrolled along with the selection's end, other text comes under the
   * finger that holds it, which selects that too, and so on to the end of the note. (iOS doesn't tell the page about a
   * finger on a selection's handle.) Only a selection the keyboard has just covered whole is brought back, once, when
   * nothing has changed it for a moment.
   */
  const showSelected = (el: HTMLElement, range: Range) => {
    if (!covered) return
    const wait = Math.max(fingerDown() ? RESTS : 0, selected + RESTS - Date.now())
    if (wait > 0) return soon(wait)
    covered = false
    const box = scroller(el)
    const lines = [...range.getClientRects()].filter((r) => r.height)
    if (!box || !lines.length) return
    const top = Math.min(...lines.map((r) => r.top))
    const bottom = (vv ? vv.offsetTop + vv.height : window.innerHeight) - 28
    if (top < bottom) return
    scrolling = Date.now() + 350
    // (its first line: it can be longer than what's left of the screen)
    box.scrollBy({ top: scrollNeeded(top, lines[0].bottom, visibleTop(box) + 12, bottom - 48), behavior: 'smooth' })
  }
  const check = () => {
    const wait = Math.max(caretScrollHeld(), scrolling - Date.now())
    if (wait > 0) return soon(wait)
    const el = document.activeElement
    if (!keyboard.get().open || !(el instanceof HTMLElement) || !el.isContentEditable) return
    const sel = window.getSelection()
    if (!sel?.rangeCount) return
    if (!sel.isCollapsed && touch.matches) return showSelected(el, sel.getRangeAt(0))
    const at = sel.getRangeAt(0).cloneRange()
    at.collapse(false)
    let r: DOMRect | undefined = at.getClientRects()[0] ?? at.getBoundingClientRect()
    // an empty line has no text to measure: its block instead
    if (!r || (!r.height && !r.top)) {
      const n = sel.focusNode
      const block = n instanceof Element ? n : n?.parentElement
      // not the whole note (the cursor on a picture, an AI to-do's buttons...): its bottom is the
      // note's end, and scrolling to it would throw you to the bottom of the note
      if (!block || block === el || block.contains(el)) return
      r = block.getBoundingClientRect()
    }
    if (!r) return
    const bottom = (vv ? vv.offsetTop + vv.height : window.innerHeight) - 28
    // taller than the screen: not a line to show, and scrolling to its bottom would lose your place
    if (r.height > (vv ? vv.height : window.innerHeight) / 2) return
    const box = scroller(el)
    if (!box) return
    let by = r.bottom > bottom ? r.bottom - bottom + 48 : 0
    // or behind the bar over the top of the note, while it shows; further up you scrolled away from it yourself,
    // unless the keyboard has just opened: then the note moved under it (something above it closed)
    const bar = parseFloat(getComputedStyle(box).getPropertyValue('--sticky-top')) || 0
    const top = box.getBoundingClientRect().top
    if (!by && sel.isCollapsed && r.top < top + bar && (fresh || (bar && r.bottom > top))) {
      // (scrolling up brings the bar back when it has slid away: from below where it will be)
      by = r.top - (fresh ? visibleTop(box) : top + bar) - 12
    }
    if (!by) return
    scrolling = Date.now() + 350
    box.scrollBy({ top: by, behavior: 'smooth' })
  }
  const soon = (ms = 60) => {
    clearTimeout(timer)
    timer = setTimeout(check, ms)
  }
  // the keyboard has just come up (the app shrinks a moment later), the cursor moved, or a new line
  keyboard.subscribe(() => {
    covered = keyboard.get().open
    fresh = covered && !scrolled
    if (!keyboard.get().open) return
    soon(120)
    setTimeout(check, 450)
    clearTimeout(settled)
    settled = setTimeout(() => (fresh = false), 1200)
  })
  const quietly = { capture: true, passive: true }
  const yours = () => {
    fresh = false
    scrolled = true
  }
  window.addEventListener(
    'touchstart',
    (e) => {
      fresh = scrolled = covered = false
      touchY = e.touches[0]?.clientY ?? 0
    },
    quietly,
  )
  window.addEventListener('touchmove', (e) => Math.abs((e.touches[0]?.clientY ?? 0) - touchY) > 10 && yours(), quietly)
  window.addEventListener('wheel', () => (yours(), (covered = false)), quietly)
  vv?.addEventListener('resize', () => soon(80))
  document.addEventListener('selectionchange', () => {
    selected = Date.now()
    soon()
  })
}

/**
 * The notes live in this browser's storage first (and only, with no server). Browsers may clear a
 * site's storage when space runs low, and Safari clears it for sites unused for a few weeks unless
 * they're on the Home Screen: ask for it to be kept. (Granted quietly when it's installed or used
 * a lot; asking again later is harmless.)
 */
function keepStorage() {
  const s = navigator.storage
  if (!s?.persist) return
  void s
    .persisted()
    .then((yes) => (yes ? true : s.persist()))
    .catch(() => false)
}

// Offline support: cache the app shell so it opens with no connection.
if ('serviceWorker' in navigator && import.meta.env.PROD && location.protocol !== 'capacitor:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('service worker registration failed', err))
  })
}
