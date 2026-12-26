import { flushSync } from 'react-dom'
import { dropPlace } from '../lib/noteTabs'

/**
 * Moving a tab along the tab bar (NoteTabs). A finger holds a tab a moment, which lifts it; a mouse
 * or pencil just drags it. The others make room as it passes, the bar scrolls when it's held near an
 * end, and letting go puts it there. A quick finger still scrolls the bar.
 */

const HOLD = 280
const SLOP = 8
/** this near an end of the bar, it scrolls */
const END = 40
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export interface Carry {
  /** the pointer is here now */
  to: (x: number) => void
  /** let go: it stays where it is, or (false) goes back */
  end: (drop: boolean) => void
}

/** Lifts `tab`, held at `x0`. `onDrop` gets its new place, when that's another one. */
export function carryTab(bar: HTMLElement, tab: HTMLElement, x0: number, onDrop: (to: number) => void): Carry {
  const all = [...bar.querySelectorAll<HTMLElement>('.note-tab')]
  const from = all.indexOf(tab)
  const boxes = all.map((t) => ({ left: t.offsetLeft, width: t.offsetWidth }))
  const gap = boxes.length > 1 ? boxes[1].left - boxes[0].left - boxes[0].width : 0
  const last = boxes[boxes.length - 1]
  const [least, most] = [boxes[0].left - boxes[from].left, last.left + last.width - boxes[from].left - boxes[from].width]
  const scroll0 = bar.scrollLeft
  let x = x0
  let by = 0
  let to = from
  let frame = 0
  let done = false
  tab.dataset.lifted = ''
  if (!calm()) all.forEach((t) => t !== tab && (t.style.transition = `transform 180ms ${EASE}`))

  const paint = () => {
    by = Math.max(least, Math.min(most, x - x0 + bar.scrollLeft - scroll0))
    tab.style.transform = `translateX(${by}px)`
    const now = dropPlace(boxes, from, by)
    if (now === to) return
    to = now
    navigator.vibrate?.(5)
    const step = boxes[from].width + gap
    all.forEach((t, i) => {
      if (t !== tab) t.style.transform = i > from && i <= to ? `translateX(${-step}px)` : i < from && i >= to ? `translateX(${step}px)` : ''
    })
  }
  const tick = () => {
    const b = bar.getBoundingClientRect()
    const past = x < b.left + END ? x - b.left - END : x > b.right - END ? x - b.right + END : 0
    // (only once it's been moved: a tab picked up at the end of the bar doesn't run off by itself)
    if (past && Math.abs(x - x0) > SLOP) {
      const was = bar.scrollLeft
      bar.scrollLeft += Math.sign(past) * Math.min(12, Math.ceil(Math.abs(past) / 5))
      if (bar.scrollLeft !== was) paint()
    }
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)

  return {
    to: (at) => {
      if (done) return
      x = at
      paint()
    },
    end: (drop) => {
      if (done) return
      done = true
      cancelAnimationFrame(frame)
      const seen = tab.offsetLeft + by
      delete tab.dataset.lifted
      all.forEach((t) => (t.style.transition = t.style.transform = ''))
      if (drop && to !== from) flushSync(() => onDrop(to))
      // it slides the last bit into its place
      const off = seen - tab.offsetLeft
      if (off && tab.isConnected && !calm()) tab.animate([{ transform: `translateX(${off}px)` }, { transform: 'none' }], { duration: 160, easing: EASE })
    },
  }
}

/**
 * Fingers on the bar: hold a tab to lift it. (Touch events, not pointer events: only a touchmove
 * can keep iOS from scrolling the bar instead, and only one that was listened to from the start.)
 */
export function holdTabs(bar: HTMLElement, onMove: (id: string, to: number) => void): () => void {
  let held: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout>; carry: Carry | null; moved: boolean } | null = null
  const stop = (drop: boolean) => {
    const h = held
    held = null
    if (!h) return
    clearTimeout(h.timer)
    h.carry?.end(drop)
  }
  const isPen = (t: Touch) => (t as Touch & { touchType?: string }).touchType === 'stylus'
  const down = (e: TouchEvent) => {
    stop(false)
    const t = e.touches[0]
    const tab = (e.target as Element).closest<HTMLElement>('.note-tab')
    if (e.touches.length !== 1 || !tab || isPen(t)) return
    const h = { id: t.identifier, x: t.clientX, y: t.clientY, carry: null as Carry | null, moved: false, timer: setTimeout(() => {
      if (!tab.isConnected) return stop(false)
      navigator.vibrate?.(8)
      h.carry = carryTab(bar, tab, h.x, (to) => onMove(tab.dataset.tab!, to))
    }, HOLD) }
    held = h
  }
  const move = (e: TouchEvent) => {
    const t = e.touches[0]
    // (a pencil drags tabs, it doesn't scroll the bar: NoteTabs)
    if (isPen(t)) return void (e.cancelable && e.preventDefault())
    if (!held || t.identifier !== held.id) return
    if (held.carry) {
      if (e.cancelable) e.preventDefault()
      if (Math.abs(t.clientX - held.x) > SLOP) held.moved = true
      held.carry.to(t.clientX)
    } else if (Math.hypot(t.clientX - held.x, t.clientY - held.y) > SLOP) stop(false)
  }
  const up = (e: TouchEvent) => {
    // (letting go of a tab that was dragged isn't a tap on it; a slow tap still is)
    if (held?.moved && e.cancelable) e.preventDefault()
    stop(true)
  }
  const cancel = () => stop(false)
  // (Android's long press asks for a menu)
  const menu = (e: Event) => held && e.preventDefault()
  bar.addEventListener('touchstart', down, { passive: true })
  bar.addEventListener('touchmove', move, { passive: false })
  bar.addEventListener('touchend', up, { passive: false })
  bar.addEventListener('touchcancel', cancel)
  bar.addEventListener('contextmenu', menu)
  return () => {
    stop(false)
    bar.removeEventListener('touchstart', down)
    bar.removeEventListener('touchmove', move)
    bar.removeEventListener('touchend', up)
    bar.removeEventListener('touchcancel', cancel)
    bar.removeEventListener('contextmenu', menu)
  }
}

/**
 * A mouse or pencil, from its pointerdown on a tab: along the bar it moves the tab. `pullOut`: it
 * left the bar, and something else takes over (side by side) – call `back` when it returns.
 */
export function dragTab(e: { clientX: number; clientY: number; pointerId: number }, bar: HTMLElement, tab: HTMLElement, onDrop: (to: number) => void, onDone: () => void, pullOut?: (ev: PointerEvent, back: (ev: PointerEvent) => void) => void): () => void {
  const { clientX: x0, clientY: y0, pointerId } = e
  let carry: Carry | null = null
  const finish = (drop: boolean) => {
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', up)
    removeEventListener('pointercancel', cancel)
    removeEventListener('keydown', key, true)
    document.body.classList.remove('pane-dragging')
    carry?.end(drop)
    carry = null
  }
  const listen = () => {
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', cancel)
    addEventListener('keydown', key, true)
  }
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    if (!carry && Math.hypot(ev.clientX - x0, ev.clientY - y0) < SLOP) return
    if (pullOut && !overBar(bar, ev)) {
      finish(false)
      return pullOut(ev, (again) => {
        if (!tab.isConnected) return
        listen()
        move(again)
      })
    }
    if (!carry) {
      carry = carryTab(bar, tab, x0, onDrop)
      document.body.classList.add('pane-dragging')
    }
    ev.preventDefault()
    carry.to(ev.clientX)
  }
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    const was = Boolean(carry)
    finish(true)
    if (was) onDone()
  }
  const cancel = () => finish(false)
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !carry) return
    ev.stopPropagation()
    finish(false)
    // (the button is still down: its click isn't one)
    addEventListener('pointerup', onDone, { once: true })
  }
  listen()
  return () => finish(false)
}

/** on the tab bar, or only just off it */
export function overBar(bar: HTMLElement, at: { clientX: number; clientY: number }) {
  const b = bar.getBoundingClientRect()
  return at.clientY > b.top - 16 && at.clientY < b.bottom + 16 && at.clientX > b.left - 16 && at.clientX < b.right + 16
}
