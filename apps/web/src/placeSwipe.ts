// Phones: the swipes from the screen's edges that go through the open tabs, and between Ask your notes and the workspace.
import { useEffect, useRef } from 'react'
import { safeLocalGet, safeLocalSet } from './lib/store'
import { selectingInk } from './appSwipe'
import { closableFrom } from './components/AskChatDock'

/**
 * From left to right on a phone: folders › notes › the open tabs, in order › Ask your notes or the
 * workspace, whichever was used last › the other one. From either of those two, the right edge goes
 * to the other; the left edge goes back the way they lie: the second, the first, the note.
 * (The folders, the notes and the chat over a note have their own swipes: usePaneSwipe, useChatSlide.)
 */
export type Place = 'chat' | 'workspace'
const KEY = 'nodaro.lastPlace'
/** Ask your notes or the workspace: the one last on screen (kept on this device) */
export const lastPlace = (): Place => (safeLocalGet<{ v?: Place }>(KEY, {}).v === 'workspace' ? 'workspace' : 'chat')
export const rememberPlace = (v: Place) => safeLocalSet(KEY, { v })

export interface EdgeTurn {
  /** the finger has set off: what comes in is put just off the screen */
  begin: () => void
  /** how far in it is (0–1); `animate`: it was let go and slides the rest of the way */
  at: (p: number, animate: boolean) => void
  /** it's there (or back where it was) */
  end: (go: boolean) => void
}
export type On = 'note' | Place

export const EASE = '220ms cubic-bezier(0.2, 0.8, 0.2, 1)'
// these have gestures of their own (the tab bar scrolls sideways)
const NOT_FROM = '.note-tabs, .ink-knob, .image-viewer, .canvas-editor, .cook-mode, .dialog, .menu'
const onOf = (el: Element): On | null =>
  el.closest(NOT_FROM) ? null : el.closest('.ws-overlay:not(.ws-docked)') ? 'workspace' : el.closest('.ask-chat:not(.docked)') ? 'chat' : el.closest('.app.narrow > .panel-editor') ? 'note' : null

/** `pick`: what a swipe from this edge brings in, or null (it's not one of these swipes). */
export function useEdgeTurns(enabled: boolean, pick: (edge: 'left' | 'right', on: On) => EdgeTurn | null) {
  const ref = useRef({ enabled, pick })
  ref.current = { enabled, pick }
  useEffect(() => {
    const EDGE = 24
    type Drag = { turn: EdgeTurn; sign: 1 | -1; on: On; id: number; x0: number; y0: number; locked: boolean; last: { x: number; t: number }[] }
    let d: Drag | null = null
    let settling: { timer: ReturnType<typeof setTimeout>; done: () => void } | null = null
    const settle = (turn: EdgeTurn, go: boolean) => {
      turn.at(go ? 1 : 0, true)
      const done = () => {
        settling = null
        turn.end(go)
      }
      settling = { timer: setTimeout(done, 230), done }
    }
    /** iOS can keep a touch to itself without saying it ended: what was coming in goes back */
    const drop = () => {
      const drag = d
      d = null
      if (drag?.locked) settle(drag.turn, false)
    }
    const down = (e: TouchEvent) => {
      if (d?.locked && ![...e.touches].some((t) => t.identifier === d!.id)) drop()
      if (d?.locked) return // (another finger)
      d = null
      const t = e.touches[0]
      if (settling || !ref.current.enabled || e.touches.length !== 1 || (t as Touch & { touchType?: string }).touchType === 'stylus') return
      // (the chat goes back with a swipe right from anywhere on it, as when it's put away)
      const edge = t.clientX <= EDGE ? 'left' : t.clientX >= innerWidth - EDGE ? 'right' : closableFrom(e.target) ? 'left' : null
      const on = edge && e.target instanceof Element ? onOf(e.target) : null
      const turn = edge && on && ref.current.pick(edge, on)
      if (turn) d = { turn, sign: edge === 'left' ? 1 : -1, on: on!, id: t.identifier, x0: t.clientX, y0: t.clientY, locked: false, last: [] }
    }
    const move = (e: TouchEvent) => {
      const t = d && [...e.touches].find((x) => x.identifier === d!.id)
      if (!d || !t) return
      const dx = (t.clientX - d.x0) * d.sign
      const dy = Math.abs(t.clientY - d.y0)
      if (!d.locked) {
        // (two fingers pinch; up or down scrolls)
        if (e.touches.length > 1 || selectingInk() || (dy > 14 && dy > Math.abs(dx)) || dx < -10) return void (d = null)
        if (dx < 10 || dx < dy * 1.2) return
        d.locked = true
        d.turn.begin()
      }
      if (e.cancelable) e.preventDefault()
      // (a terminal under the finger would scroll)
      if (d.on === 'workspace') e.stopPropagation()
      d.last = [...d.last.slice(-4), { x: t.clientX, t: performance.now() }]
      d.turn.at(Math.max(0, Math.min(1, dx / innerWidth)), false)
    }
    const up = (e: TouchEvent) => {
      const t = d && [...e.changedTouches].find((x) => x.identifier === d!.id)
      if (!d || !t) return
      if (e.type === 'touchcancel') return drop()
      const drag = d
      d = null
      if (!drag.locked) return
      const a = drag.last[0]
      const b = drag.last[drag.last.length - 1]
      const v = b.t > a.t ? ((b.x - a.x) / (b.t - a.t)) * drag.sign : 0
      // far enough along, or a flick (and not on its way back)
      settle(drag.turn, v > 0.45 || ((t.clientX - drag.x0) * drag.sign > innerWidth * 0.35 && v > -0.45))
    }
    const onVis = () => document.visibilityState === 'hidden' && drop()
    const passive = { capture: true, passive: true }
    window.addEventListener('touchstart', down, passive)
    window.addEventListener('touchmove', move, { capture: true, passive: false })
    window.addEventListener('touchend', up, passive)
    window.addEventListener('touchcancel', up, passive)
    window.addEventListener('pagehide', drop)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('touchstart', down, passive)
      window.removeEventListener('touchmove', move, { capture: true })
      window.removeEventListener('touchend', up, passive)
      window.removeEventListener('touchcancel', up, passive)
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

/**
 * The tab beside the open one coming in: the open note moves off with the finger, and a page with
 * the other one's title follows it (the note itself opens once it's there).
 */
export function tabTurn(dir: 1 | -1, title: string, open: () => void): EdgeTurn {
  let page: HTMLElement | null = null
  const note = document.querySelector<HTMLElement>('.app.narrow > .panel-editor > .note-split')
  return {
    begin: () => {
      page = document.createElement('div')
      page.className = 'tab-coming'
      page.setAttribute('aria-hidden', 'true')
      page.append(Object.assign(document.createElement('b'), { textContent: title }))
      note?.parentElement?.append(page)
    },
    at: (p, animate) => {
      const move = (el: HTMLElement | null, x: number) => el && Object.assign(el.style, { transition: animate ? `transform ${EASE}` : 'none', transform: `translateX(${x}px)` })
      move(note, -dir * p * innerWidth)
      move(page, dir * (1 - p) * innerWidth)
    },
    end: (go) => {
      if (go) open()
      if (note) note.style.transition = note.style.transform = ''
      const was = page
      if (!go || !was) return was?.remove()
      // it gives way to the note, drawn by then
      setTimeout(() => (was.style.transition = 'opacity 160ms', was.style.opacity = '0'), 120)
      setTimeout(() => was.remove(), 300)
    },
  }
}

let tidy = 0
/**
 * The chat or the workspace coming in from the right, over what's there – or, `leaving`, going off to
 * the right, with what `begin` drew under it (its place while it moves: styles/place-swipe.css).
 */
export function placeTurn(place: Place, begin: () => void, end: (go: boolean) => void, leaving = false): EdgeTurn {
  const root = document.documentElement
  const at = (p: number, animate: boolean) => {
    root.style.setProperty('--place-x', `${(leaving ? p : 1 - p) * innerWidth}px`)
    root.style.setProperty('--place-ease', animate ? `transform ${EASE}` : 'none')
  }
  return {
    begin: () => {
      cancelAnimationFrame(tidy)
      at(0, false)
      root.dataset.placeMoving = place
      begin()
    },
    at,
    end: (go) => {
      end(go)
      // (once that's drawn: nothing flashes)
      tidy = requestAnimationFrame(() => {
        tidy = requestAnimationFrame(() => {
          delete root.dataset.placeMoving
          root.style.removeProperty('--place-x')
          root.style.removeProperty('--place-ease')
        })
      })
    },
  }
}
