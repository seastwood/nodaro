// App (App.tsx): the columns and screens following the finger – iPad columns, and phone screens like iOS.
import { useEffect, useRef } from 'react'

/**
 * iPad (and touch computers): the folders and notes columns follow the finger. Swipe right from the
 * left edge, or on a column, and the next column slides in as you drag – the note making room; swipe
 * left on a column and it slides away. Let go far enough along (or with a flick) and it goes there,
 * else it slides back. What can't follow (the folders over the note, on a narrower screen; the link
 * trail) happens on the flick, as before. Pencil and mouse are ignored, and so are vertical moves.
 */
export type Column = 'folders' | 'list'
export function useSideSwipe(
  enabled: boolean,
  api: {
    /** the column a swipe right brings in (null: one that can't follow the finger – `open` does it) */
    willOpen: () => Column | null
    /** the column a swipe left puts away (null: as above, with `close`) */
    willClose: () => Column | null
    open: () => void
    close: () => void
    /** a note reached by a link: back along the links (no sliding), if there is one */
    linkBack: () => boolean
    /** the finger is moving this column (opening: it's on screen, starting fully to the left) */
    begin: (c: Column, opening: boolean) => void
    /** done: shown or not; `undo` puts the columns back as they were before an opening that went back */
    end: (undo: boolean) => void
  },
) {
  const ref = useRef({ enabled, api })
  ref.current = { enabled, api }
  useEffect(() => {
    const EDGE = 28
    type Drag = { x0: number; y0: number; fromEdge: boolean; onPanel: boolean; t0: number; locked: null | { opening: boolean; col: Column | null }; last: { x: number; t: number }[] }
    let d: Drag | null = null
    const CLS: Record<Column, string> = { folders: '.panel-sidebar', list: '.panel-list' }
    const el = (c: Column) => document.querySelector<HTMLElement>(CLS[c])
    const width = (c: Column) => el(c)?.getBoundingClientRect().width || 300
    const put = (c: Column, margin: number, animate: boolean) => {
      const e = el(c)
      if (!e) return
      e.style.transition = animate ? 'margin-left 200ms cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none'
      e.style.marginLeft = `${margin}px`
    }
    const clear = (c: Column) => {
      const e = el(c)
      if (e) e.style.transition = e.style.marginLeft = ''
    }
    const down = (e: TouchEvent) => {
      // (a second finger, or a swipe that never got its end: the column isn't left half-way)
      settle()
      const t = e.touches[0]
      if (!ref.current.enabled || e.touches.length !== 1 || !t || (t as Touch & { touchType?: string }).touchType === 'stylus') return
      const target = e.target as Element
      // the picture viewer and the chat have their own gestures
      if (target.closest?.('.ink-knob, .image-viewer, .file-viewer, .present, .canvas-editor, .ask-chat, .ask-dock, .dialog, .menu, .cook-mode, .ws-overlay:not(.ws-docked)') || document.querySelector('.ask-chat:not(.docked)')) return
      const fromEdge = t.clientX <= EDGE
      const onPanel = Boolean(target.closest?.('.sidebar, .list-col')) && !target.closest?.('input, textarea, [contenteditable="true"]')
      if (!fromEdge && !onPanel) return
      d = { x0: t.clientX, y0: t.clientY, fromEdge, onPanel, t0: Date.now(), locked: null, last: [] }
      // what was touched may be taken off the page during the swipe: from then on only it hears of the finger
      const lost = (f: (e: TouchEvent) => void) => (e: Event) => void (!target.isConnected && f(e as TouchEvent))
      stopLost()
      const [onMove, onUp] = [lost(move), lost(up)]
      target.addEventListener('touchmove', onMove, { passive: false })
      target.addEventListener('touchend', onUp)
      target.addEventListener('touchcancel', onUp)
      stopLost = () => {
        target.removeEventListener('touchmove', onMove)
        target.removeEventListener('touchend', onUp)
        target.removeEventListener('touchcancel', onUp)
      }
    }
    let stopLost = () => {}
    const move = (e: TouchEvent) => {
      const t = e.touches[0]
      if (!d || !t) return
      const dx = t.clientX - d.x0
      const dy = t.clientY - d.y0
      if (!d.locked) {
        if (fingerBusy()) return void (d = null)
        if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) return void (d = null) // scrolling
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return
        const opening = dx > 0
        if (!opening && !d.onPanel) return void (d = null)
        if (opening && d.fromEdge && ref.current.api.linkBack()) return void (d = null)
        const col = opening ? ref.current.api.willOpen() : ref.current.api.willClose()
        d.locked = { opening, col }
        if (col) {
          ref.current.api.begin(col, opening)
          if (opening) ref.current.api.open()
        }
      }
      if (e.cancelable) e.preventDefault()
      const { opening, col } = d.locked
      if (!col) return
      d.last = [...d.last.slice(-4), { x: t.clientX, t: performance.now() }]
      const w = width(col)
      put(col, opening ? Math.min(0, Math.max(-w, -w + dx)) : Math.min(0, Math.max(-w, dx)), false)
    }
    const up = (e: TouchEvent) => settle(e.changedTouches[0]?.clientX)
    /** the finger let go, at `x` (not known: where it was last seen) */
    const settle = (x?: number) => {
      stopLost()
      const drag = d
      d = null
      if (!drag?.locked) return
      const dx = (x ?? drag.last[drag.last.length - 1]?.x ?? drag.x0) - drag.x0
      const { opening, col } = drag.locked
      if (!col) {
        // what can't follow the finger: on a flick, as before
        if (Date.now() - drag.t0 < 800 && Math.abs(dx) > 60) (opening ? ref.current.api.open : ref.current.api.close)()
        return
      }
      const a = drag.last[0]
      const b = drag.last[drag.last.length - 1]
      const v = a && b && b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0
      const w = width(col)
      const go = opening ? dx > w * 0.35 || v > 0.45 : -dx > w * 0.35 || v < -0.45
      if (opening) {
        put(col, go ? 0 : -w, true)
        setTimeout(() => {
          ref.current.api.end(!go)
          // (let go too soon: it's leaving – kept out of sight until it's gone)
          if (go) clear(col)
        }, 210)
      } else {
        put(col, go ? -w : 0, true)
        setTimeout(() => {
          if (go) ref.current.api.close()
          ref.current.api.end(false)
          if (!go) clear(col)
        }, 210)
      }
    }
    window.addEventListener('touchstart', down, { passive: true, capture: true })
    window.addEventListener('touchmove', move, { passive: false, capture: true })
    window.addEventListener('touchend', up, { passive: true, capture: true })
    window.addEventListener('touchcancel', up, { passive: true, capture: true })
    return () => {
      stopLost()
      window.removeEventListener('touchstart', down, { capture: true })
      window.removeEventListener('touchmove', move, { capture: true })
      window.removeEventListener('touchend', up, { capture: true })
      window.removeEventListener('touchcancel', up, { capture: true })
    }
  }, [])
}

export type Pane = 'folders' | 'list' | 'note'
const PANE_CLASS: Record<Pane, string> = { folders: '.panel-sidebar', list: '.panel-list', note: '.panel-editor' }

/** The finger is busy: it held handwriting and slides on to select more of it, or it carries a tab along the bar or a block down the note. */
export const fingerBusy = () => Boolean(document.querySelector('.ink-input[data-dragging], .note-tab[data-lifted], [data-carried]'))

/**
 * Phones: the screens – folders › notes › note (› chat, AskChat.tsx) – move with the finger, like
 * iOS: swipe right (from the left edge, or anywhere on the folders or notes) and the screen slides
 * away to show the one before underneath; swipe left (from the right edge, or anywhere on the
 * folders or notes) and the next slides in over it. Let go far enough along (or with a flick) and
 * it goes there; else it slides back. On a note reached through links, the left edge goes back
 * along the links first; with a tab before the open one, it goes to that (placeSwipe.ts).
 */
export function usePaneSwipe(
  enabled: boolean,
  api: {
    current: () => Pane
    prev: () => Pane | null
    next: () => Pane | null
    /** a note reached by a link: back to that note (no sliding), if there is one */
    linkBack: () => boolean
    begin: (p: Pane) => void
    finish: (p: Pane | null) => void
  },
) {
  const ref = useRef({ enabled, api })
  ref.current = { enabled, api }
  useEffect(() => {
    const EDGE = 24
    type Drag = { id: number; x0: number; y0: number; edge: 'left' | 'right' | null; onPanel: boolean; locked: null | { dir: 'back' | 'fwd'; from: Pane; to: Pane | 'link' }; last: { x: number; t: number }[] }
    let d: Drag | null = null
    /** let go, and still sliding to its place */
    let settling: { timer: ReturnType<typeof setTimeout>; done: () => void } | null = null
    let stopLost = () => {}
    const W = () => innerWidth
    const screen = (p: Pane) => document.querySelector<HTMLElement>(PANE_CLASS[p])
    const paint = (dir: 'back' | 'fwd', from: Pane, to: Pane, p: number, animate: boolean) => {
      const [cur, other] = [screen(from), screen(to)]
      const tr = animate ? 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 220ms' : 'none'
      for (const e of [cur, other]) if (e) e.style.transition = tr
      if (dir === 'back') {
        if (cur) Object.assign(cur.style, { transform: `translateX(${p * W()}px)`, zIndex: '3', boxShadow: '-8px 0 24px rgba(0,0,0,0.12)' })
        if (other) Object.assign(other.style, { transform: `translateX(${-28 * (1 - p)}%)`, opacity: String(0.7 + 0.3 * p), zIndex: '1' })
      } else {
        if (other) Object.assign(other.style, { transform: `translateX(${(1 - p) * W()}px)`, zIndex: '3', boxShadow: '-8px 0 24px rgba(0,0,0,0.12)' })
        if (cur) Object.assign(cur.style, { transform: `translateX(${-28 * p}%)`, opacity: String(1 - 0.3 * p), zIndex: '1' })
      }
    }
    const clear = () =>
      document.querySelectorAll<HTMLElement>('.app > .panel').forEach((e) => {
        for (const k of ['transition', 'transform', 'opacity', 'zIndex', 'boxShadow'] as const) e.style[k] = ''
      })
    const settle = ({ dir, from, to }: { dir: 'back' | 'fwd'; from: Pane; to: Pane }, go: boolean) => {
      // (something else was opened meanwhile: that stays)
      const still = () => ref.current.api.current() === from
      if (still()) paint(dir, from, to, go ? 1 : 0, true)
      const done = () => {
        settling = null
        ref.current.api.finish(go && still() ? to : null)
        // (once that's drawn – unless a finger moves the screens again by then)
        requestAnimationFrame(() => requestAnimationFrame(() => !d?.locked && !settling && clear()))
      }
      settling = { timer: setTimeout(done, 230), done }
    }
    /**
     * A swipe that never got its end (a second finger, iOS keeping the touch to itself, another screen opened):
     * the screens go back. Left as it was, the one coming in stayed set aside, and showed off to the side once opened.
     */
    const drop = () => {
      stopLost()
      const l = d?.locked
      d = null
      if (l && l.to !== 'link') settle({ ...l, to: l.to }, false)
    }
    const down = (e: TouchEvent) => {
      if (d?.locked && [...e.touches].some((t) => t.identifier === d!.id)) return // (another finger)
      drop()
      const t = e.touches[0]
      if (!ref.current.enabled || e.touches.length !== 1 || !t || (t as Touch & { touchType?: string }).touchType === 'stylus') return
      const el = e.target as Element
      // the chat, the picture viewer and cook mode have their own gestures
      if (el.closest?.('.ink-knob, .ask-chat, .image-viewer, .file-viewer, .present, .canvas-editor, .cook-mode, .dialog, .menu, .ws-overlay:not(.ws-docked)') || document.querySelector('.ask-chat:not(.docked)')) return
      const edge = t.clientX <= EDGE ? 'left' : t.clientX >= W() - EDGE ? 'right' : null
      const onPanel = Boolean(el.closest?.('.sidebar, .list-col')) && !el.closest?.('input, textarea, [contenteditable="true"]')
      if (!edge && !onPanel) return
      d = { id: t.identifier, x0: t.clientX, y0: t.clientY, edge, onPanel, locked: null, last: [] }
      // what was touched may be taken off the page during the swipe: from then on only it hears of the finger
      const lost = (f: (e: TouchEvent) => void) => (e: Event) => void (!el.isConnected && f(e as TouchEvent))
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
    const move = (e: TouchEvent) => {
      const t = d && [...e.touches].find((x) => x.identifier === d!.id)
      if (!d || !t) return
      const dx = t.clientX - d.x0
      const dy = t.clientY - d.y0
      if (!d.locked) {
        if (settling) return // (the swipe before this one is still landing)
        if (e.touches.length > 1 || fingerBusy()) return void (d = null)
        if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) return void (d = null) // scrolling
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return
        const dir = dx > 0 ? 'back' : 'fwd'
        const cur = ref.current.api.current()
        // the note's right edge is the chat's
        if (dir === 'fwd' && (cur === 'note' || !(d.edge === 'right' || d.onPanel))) return void (d = null)
        if (dir === 'back' && !(d.edge === 'left' || d.onPanel)) return void (d = null)
        if (dir === 'back' && cur === 'note' && d.edge === 'left' && ref.current.api.linkBack()) {
          d.locked = { dir, from: cur, to: 'link' }
          return
        }
        const to = dir === 'back' ? ref.current.api.prev() : ref.current.api.next()
        if (!to) return void (d = null)
        d.locked = { dir, from: cur, to }
        ref.current.api.begin(to)
      }
      if (e.cancelable) e.preventDefault()
      const { dir, from, to } = d.locked
      if (to === 'link') return
      if (ref.current.api.current() !== from) return drop()
      d.last = [...d.last.slice(-4), { x: t.clientX, t: performance.now() }]
      const p = Math.max(0, Math.min(1, Math.abs(dx) / W()))
      paint(dir, from, to, (dir === 'back') === dx > 0 ? p : 0, false)
    }
    const up = (e: TouchEvent) => {
      const t = d && [...e.changedTouches].find((x) => x.identifier === d!.id)
      if (!d || !t) return
      if (e.type === 'touchcancel') return drop()
      stopLost()
      const drag = d
      d = null
      if (!drag.locked) return
      const { dir, from, to } = drag.locked
      if (to === 'link') return // went back along the links already
      const dx = t.clientX - drag.x0
      const a = drag.last[0]
      const b = drag.last[drag.last.length - 1]
      const v = a && b && b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0
      const go = Math.abs(dx) > W() * 0.35 ? (dir === 'back') === dx > 0 : dir === 'back' ? v > 0.45 : v < -0.45
      settle({ dir, from, to }, go)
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
