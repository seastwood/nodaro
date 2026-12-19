// The Ask chat (AskChat.tsx): the panel beside the note, its slide on a phone, and where a swipe can put it away.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { safeLocalGet, safeLocalSet, useStore } from '../lib/store'
import { askChat, closeAskChat, type AskChatTarget } from '../lib/askChat'

const DOCK_WIDTH = 'nodaro.chatWidth'
const clampDock = (w: number) => Math.round(Math.max(320, Math.min(w, innerWidth * 0.6)))
/** how wide the panel beside the note is (or will be, opening) */
export const dockWidth = () => clampDock(safeLocalGet<number>(DOCK_WIDTH, 420))

/** The panel beside the note: its left edge dragged to make it wider or narrower (remembered). */
export function ChatDock({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(() => safeLocalGet<number>(DOCK_WIDTH, 420))
  const clamp = clampDock
  // being swiped in from the edge: starts off past it (then the finger moves it)
  const dragX = useStore(askChat, (s) => s.dragX)
  const drag = (e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const start = width
    let now = start
    const move = (m: PointerEvent) => {
      now = clamp(start + (startX - m.clientX))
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
    <aside className="ask-dock" style={{ width: clamp(width), ...(dragX != null ? { marginRight: -dragX } : {}) }}>
      <div className="ask-dock-edge" onPointerDown={drag} role="separator" aria-orientation="vertical" aria-label="Drag to resize the chat" title="Drag to resize" />
      {children}
    </aside>
  )
}

/**
 * Touch screens: the chat slides in from the right edge over a note – following the finger, and
 * opening if it's pulled far enough (or flicked), else sliding back – and out again the same way,
 * pulled right from its left edge. So swiping goes folders › notes › note › chat and back. Beside
 * the note (a big screen), the swipe just shows or hides the panel.
 */
export function useChatSlide(docked: boolean, openable: () => AskChatTarget | null) {
  const dockedRef = useRef(docked)
  dockedRef.current = docked
  const openableRef = useRef(openable)
  openableRef.current = openable
  useEffect(() => {
    const EDGE = 24
    type Drag = { mode: 'open' | 'close'; x0: number; y0: number; locked: boolean; wasHidden: boolean; target: AskChatTarget | null; last: { x: number; t: number }[] }
    let d: Drag | null = null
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
        e.style.transition = animate ? `margin-right ${ease}` : 'none'
        e.style.marginRight = `${-x}px`
      } else {
        e.style.transition = animate ? `transform ${ease}` : 'none'
        e.style.transform = `translateX(${x}px)`
      }
    }
    const settle = (x: number, then: () => void) => {
      place(x, true)
      setTimeout(() => {
        then()
        const e = el()
        if (e) {
          e.style.transition = ''
          e.style.transform = ''
          e.style.marginRight = ''
        }
      }, 230)
    }
    const down = (ev: TouchEvent) => {
      const t = ev.touches[0]
      d = null
      if (ev.touches.length !== 1 || !t || (t as Touch & { touchType?: string }).touchType === 'stylus') return
      const s = askChat.get()
      const showing = Boolean((s.target && !s.hidden) || s.browsing)
      if (dockedRef.current) {
        // beside the note: a plain swipe shows or hides the panel
        if (!showing && t.clientX > innerWidth - EDGE) {
          const target = openableRef.current()
          if (target) d = { mode: 'open', x0: t.clientX, y0: t.clientY, locked: false, wasHidden: false, target, last: [] }
        } else if (showing) {
          // a swipe right anywhere on it (not in the box being typed in, or text that scrolls sideways)
          if (closableFrom(ev.target)) d = { mode: 'close', x0: t.clientX, y0: t.clientY, locked: false, wasHidden: false, target: null, last: [] }
        }
        return
      }
      if (!showing && t.clientX > W() - EDGE) {
        const target = s.hidden && s.target ? s.target : openableRef.current()
        if (target) d = { mode: 'open', x0: t.clientX, y0: t.clientY, locked: false, wasHidden: s.hidden, target, last: [] }
      } else if (showing && closableFrom(ev.target)) {
        d = { mode: 'close', x0: t.clientX, y0: t.clientY, locked: false, wasHidden: false, target: null, last: [] }
      }
    }
    const move = (ev: TouchEvent) => {
      const t = ev.touches[0]
      if (!d || !t) return
      const dx = t.clientX - d.x0
      const dy = t.clientY - d.y0
      if (!d.locked) {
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
      if (!d?.locked) return void (d = null)
      const drag = d
      d = null
      const t = ev.changedTouches[0]
      const dx = (t?.clientX ?? drag.x0) - drag.x0
      // how fast at the end (px/ms; + rightwards)
      const a = drag.last[0]
      const b = drag.last[drag.last.length - 1]
      const v = a && b && b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0
      const far = Math.abs(dx) > W() * 0.35
      if (drag.mode === 'open') {
        if (far || v < -0.45) settle(0, () => askChat.set({ dragX: null }))
        else settle(W(), () => (drag.wasHidden ? askChat.set({ hidden: true, dragX: null }) : closeAskChat()))
      } else {
        if (far || v > 0.45) settle(W(), () => closeAskChat())
        else settle(0, () => undefined)
      }
    }
    window.addEventListener('touchstart', down, { passive: true })
    window.addEventListener('touchmove', move, { passive: false })
    window.addEventListener('touchend', up, { passive: true })
    window.addEventListener('touchcancel', up, { passive: true })
    return () => {
      window.removeEventListener('touchstart', down)
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', up)
      window.removeEventListener('touchcancel', up)
    }
  }, [])
}

/** Where a swipe right can start to put the chat away: anywhere on it but the box being typed in, menus, and code or tables that scroll sideways. */
export function closableFrom(target: EventTarget | null): boolean {
  const el = target as Element | null
  return Boolean(el?.closest?.('.ask-chat') && !el.closest('textarea, input, select, pre, table, .menu, .ask-browser-tools'))
}
