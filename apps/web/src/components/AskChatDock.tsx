// The Ask chat (AskChat.tsx): the panel beside the note, its slide on a phone, and where a swipe can put it away.
import { fingerBusy } from '../appSwipe'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { safeLocalGet, safeLocalSet, useStore } from '../lib/store'
import { askChat, closeAskChat, type AskChatTarget } from '../lib/askChat'
import { settings, useSettings } from '../lib/settings'

const DOCK_WIDTH = 'nodaro.chatWidth'
const clampDock = (w: number) => Math.round(Math.max(320, Math.min(w, innerWidth * 0.6)))
/** how wide the panel beside the note is (or will be, opening) */
export const dockWidth = () => clampDock(safeLocalGet<number>(DOCK_WIDTH, 420))
/** the panel beside the note sits on its left (Settings › Appearance › Ask chat side) */
export const useAskLeft = () => useSettings((s) => s.askSide === 'left')
const askLeft = () => settings.get().askSide === 'left'

/** The panel beside the note: its inner edge (the one next to the note) dragged to make it wider or narrower (remembered). */
export function ChatDock({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(() => safeLocalGet<number>(DOCK_WIDTH, 420))
  const clamp = clampDock
  // being swiped in from the edge: starts off past it (then the finger moves it)
  const dragX = useStore(askChat, (s) => s.dragX)
  const left = useAskLeft()
  const drag = (e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const start = width
    let now = start
    const move = (m: PointerEvent) => {
      now = clamp(start + (left ? m.clientX - startX : startX - m.clientX))
      setWidth(now)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing-chat')
      safeLocalSet(DOCK_WIDTH, now)
    }
    document.body.classList.add('resizing-chat')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <aside className={`ask-dock${left ? ' at-left' : ''}`} style={{ width: clamp(width), ...(dragX != null ? { [left ? 'marginLeft' : 'marginRight']: -dragX } : {}) }}>
      <div className="ask-dock-edge" onPointerDown={drag} role="separator" aria-orientation="vertical" aria-label="Drag to resize the chat" title="Drag to resize" />
      {children}
    </aside>
  )
}

/**
 * Touch screens: the chat slides in from the right edge over a note – following the finger, and
 * opening if it's pulled far enough (or flicked), else sliding back – and out again the same way,
 * pulled right from its left edge. So swiping goes folders › notes › note › chat and back. Beside
 * the note (a big screen), the swipe just shows or hides the panel. With the panel on the note's
 * left, a swipe left on it hides it (the left edge's swipe stays the folders' and notes'), and the
 * chat button brings it back.
 */
export function useChatSlide(docked: boolean, openable: () => AskChatTarget | null) {
  const dockedRef = useRef(docked)
  dockedRef.current = docked
  const openableRef = useRef(openable)
  openableRef.current = openable
  useEffect(() => {
    const EDGE = 24
    type Drag = { id: number; mode: 'open' | 'close'; x0: number; y0: number; locked: boolean; wasHidden: boolean; target: AskChatTarget | null; last: { x: number; t: number }[] }
    let d: Drag | null = null
    /** let go, and still sliding to its place */
    let settling: { timer: ReturnType<typeof setTimeout>; done: () => void } | null = null
    let stopLost = () => {}
    // what moves: the chat over the note (phone), or the panel beside it (and its width)
    const el = () => (dockedRef.current ? document.querySelector<HTMLElement>('.ask-dock') : document.querySelector<HTMLElement>('.ask-chat:not(.docked)'))
    // (beside the note: its width – known before it's there, from what it was last)
    const W = () => (dockedRef.current ? (document.querySelector('.ask-dock')?.getBoundingClientRect().width ?? dockWidth()) : innerWidth)
    // x: how far off to the right it is. Beside the note it slides out past the edge (a negative
    // margin), so the note widens with it as it goes – no gap left behind
    const place = (x: number, animate: boolean) => {
      const e = el()
      if (!e) return
      const ease = '220ms cubic-bezier(0.2, 0.8, 0.2, 1)'
      if (dockedRef.current) {
        const prop = askLeft() ? 'margin-left' : 'margin-right'
        e.style.transition = animate ? `${prop} ${ease}` : 'none'
        e.style.setProperty(prop, `${-x}px`)
      } else {
        e.style.transition = animate ? `transform ${ease}` : 'none'
        e.style.transform = `translateX(${x}px)`
      }
    }
    const settle = (x: number, then: () => void) => {
      place(x, true)
      const done = () => {
        settling = null
        then()
        const e = el()
        if (e) {
          e.style.transition = ''
          e.style.transform = ''
          e.style.marginRight = ''
          e.style.marginLeft = ''
        }
      }
      settling = { timer: setTimeout(done, 230), done }
    }
    const putBack = (drag: Drag) => {
      if (drag.mode === 'close') settle(0, () => undefined)
      else settle(W(), () => (drag.wasHidden ? askChat.set({ hidden: true, dragX: null }) : closeAskChat()))
    }
    /** A swipe that never got its end (iOS keeping the touch to itself, the app put away): the chat goes back where it was. */
    const drop = () => {
      stopLost()
      const drag = d
      d = null
      if (drag?.locked) putBack(drag)
    }
    const down = (ev: TouchEvent) => {
      if (d?.locked && [...ev.touches].some((t) => t.identifier === d!.id)) return // (another finger)
      drop()
      if (settling) return // (the swipe before this one is still landing)
      const t = ev.touches[0]
      if (ev.touches.length !== 1 || !t || (t as Touch & { touchType?: string }).touchType === 'stylus') return
      const s = askChat.get()
      const showing = Boolean((s.target && !s.hidden) || s.browsing)
      // (over a book, a swipe from the right edge turns the page – but on a phone the strip at its edge is for this)
      const over = ev.target as Element
      const start = (drag: Omit<Drag, 'id' | 'x0' | 'y0' | 'locked' | 'last'>) => {
        d = { ...drag, id: t.identifier, x0: t.clientX, y0: t.clientY, locked: false, last: [] }
        follow(over)
      }
      if (!showing && over.closest?.('.book-reader[data-swipes]') && !over.closest('.book-edge')) return
      if (dockedRef.current) {
        // beside the note: a plain swipe shows or hides the panel
        if (!showing && !askLeft() && t.clientX > innerWidth - EDGE) {
          const target = openableRef.current()
          if (target) start({ mode: 'open', wasHidden: false, target })
        } else if (showing) {
          // a swipe right anywhere on it (on the left: a swipe left) (not in the box being typed in, or text that scrolls sideways)
          if (closableFrom(ev.target)) start({ mode: 'close', wasHidden: false, target: null })
        }
        return
      }
      if (!showing && t.clientX > W() - EDGE) {
        const can = openableRef.current()
        const target = can && s.hidden && s.target ? s.target : can
        if (target) start({ mode: 'open', wasHidden: s.hidden, target })
      } else if (showing && closableFrom(ev.target)) {
        start({ mode: 'close', wasHidden: false, target: null })
      }
    }
    /** what was touched may be taken off the page during the swipe: from then on only it hears of the finger */
    const follow = (el: EventTarget) => {
      const lost = (f: (e: TouchEvent) => void) => (e: Event) => void (!(el as Node).isConnected && f(e as TouchEvent))
      const [onMove, onUp] = [lost(move), lost(up)]
      el.addEventListener('touchmove', onMove, { passive: false })
      el.addEventListener('touchend', onUp)
      el.addEventListener('touchcancel', onUp)
      stopLost = () => {
        el.removeEventListener('touchmove', onMove)
        el.removeEventListener('touchend', onUp)
        el.removeEventListener('touchcancel', onUp)
      }
    }
    const move = (ev: TouchEvent) => {
      const t = d && [...ev.touches].find((x) => x.identifier === d!.id)
      if (!d || !t) return
      // (the panel on the note's left: mirrored, so + is always towards its outer edge)
      const sign = dockedRef.current && askLeft() ? -1 : 1
      const dx = (t.clientX - d.x0) * sign
      const dy = t.clientY - d.y0
      if (!d.locked) {
        if (ev.touches.length > 1 || fingerBusy()) return void (d = null)
        if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) return void (d = null) // scrolling
        if (Math.abs(dx) < 8) return
        if ((d.mode === 'open' && dx > 0) || (d.mode === 'close' && dx < 0)) return void (d = null)
        d.locked = true
        // in it comes, from the edge (beside the note: from past the edge, the note narrowing)
        if (d.mode === 'open') askChat.set({ target: d.target, hidden: false, browsing: false, dragX: W() })
      }
      if (ev.cancelable) ev.preventDefault()
      d.last = [...d.last.slice(-4), { x: t.clientX, t: performance.now() }]
      place(d.mode === 'open' ? Math.max(0, Math.min(W(), W() + dx)) : Math.max(0, dx), false)
    }
    const up = (ev: TouchEvent) => {
      const t = d && [...ev.changedTouches].find((x) => x.identifier === d!.id)
      if (!d || !t) return
      if (ev.type === 'touchcancel') return drop()
      stopLost()
      const drag = d
      d = null
      if (!drag.locked) return
      const sign = dockedRef.current && askLeft() ? -1 : 1
      const dx = (t.clientX - drag.x0) * sign
      // how fast at the end (px/ms; + towards the outer edge)
      const a = drag.last[0]
      const b = drag.last[drag.last.length - 1]
      const v = a && b && b.t > a.t ? ((b.x - a.x) / (b.t - a.t)) * sign : 0
      const far = Math.abs(dx) > W() * 0.35
      if (drag.mode === 'open' && (far || v < -0.45)) settle(0, () => askChat.set({ dragX: null }))
      else if (drag.mode === 'close' && (far || v > 0.45)) settle(W(), () => closeAskChat())
      else putBack(drag)
    }
    const onVis = () => document.visibilityState === 'hidden' && drop()
    window.addEventListener('touchstart', down, { passive: true })
    window.addEventListener('touchmove', move, { passive: false })
    window.addEventListener('touchend', up, { passive: true })
    window.addEventListener('touchcancel', up, { passive: true })
    window.addEventListener('pagehide', drop)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('touchstart', down)
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', up)
      window.removeEventListener('touchcancel', up)
      window.removeEventListener('pagehide', drop)
      document.removeEventListener('visibilitychange', onVis)
      drop()
      if (settling) {
        clearTimeout(settling.timer)
        settling.done()
      }
    }
  }, [])
}

/** Where a swipe right can start to put the chat away: anywhere on it but the box being typed in, menus, and code or tables that scroll sideways. */
export function closableFrom(target: EventTarget | null): boolean {
  const el = target as Element | null
  return Boolean(el?.closest?.('.ask-chat') && !el.closest('textarea, input, select, pre, table, .menu, .ask-browser-tools'))
}
