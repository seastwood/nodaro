import { type Editor } from '@tiptap/core'
import { settings } from '../lib/settings'
import { HOLDERS } from './lineBetween'
import { moveBlockTo } from './removeBlock'
import { openSection } from './sectionFold'

/**
 * Moving a block up or down the note by hand, without HTML drag and drop (which a finger on an
 * iPhone or iPad doesn't start here): a line shows where it will land, and the page scrolls when
 * it's held near the top or bottom.
 */

const HOLD = 280
const SLOP = 8
/** this near the top or bottom, the page scrolls */
const EDGE = 60

export interface BlockCarry {
  /** the pointer is here now */
  to: (x: number, y: number) => void
  /** let go: it lands at the line, or (false) stays where it was */
  end: (drop: boolean) => void
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY
    if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n
  }
  return document.scrollingElement as HTMLElement | null
}

/**
 * Lifts the block at `getPos()`, drawn as `block`, held at x0, y0. It lands between the note's own
 * blocks; `inside`: in a table's cells too, and within the to-do, list item or quote it's in (not in
 * another one: a list on the way would catch it).
 */
export function carryBlock(editor: Editor, getPos: () => number | undefined, block: HTMLElement, x0: number, y0: number, inside = false): BlockCarry {
  const { view } = editor
  const line = document.createElement('div')
  line.className = 'drop-indicator'
  line.hidden = true
  document.body.appendChild(line)
  const scroller = scrollParent(view.dom)
  let [x, y] = [x0, y0]
  let moved = false
  let done = false
  let frame = 0
  block.dataset.carried = ''

  /** where it would land (a place in the note), with the line drawn there; null: nowhere */
  const place = (): number | null => {
    const from = getPos()
    const node = typeof from === 'number' ? view.state.doc.nodeAt(from) : null
    if (!node) return null
    let holder = inside ? (document.elementFromPoint(x, y)?.closest<HTMLElement>(HOLDERS) ?? null) : null
    while (holder && !holder.matches('td, th') && !holder.contains(block)) holder = holder.parentElement?.closest<HTMLElement>(HOLDERS) ?? null
    if (holder && !view.dom.contains(holder)) holder = null
    const start = holder ? view.posAtDOM(holder, 0) : 0
    const { parent } = view.state.doc.resolve(start)
    let at = start
    let index = 0
    let lineY: number | null = null
    for (let pos = start; index < parent.childCount; index++) {
      const dom = view.nodeDOM(pos)
      // (not one hidden in a folded section)
      if (dom instanceof HTMLElement && !dom.classList.contains('sec-hidden')) {
        const r = dom.getBoundingClientRect()
        if (y < r.top + r.height / 2) {
          lineY = r.top - 3
          break
        }
        lineY = r.bottom + 3
      }
      pos += parent.child(index).nodeSize
      at = pos
    }
    if (lineY === null || !parent.canReplaceWith(index, index, node.type)) return null
    const r = (holder ?? view.dom).getBoundingClientRect()
    line.style.cssText = `top:${lineY - 2}px;left:${r.left}px;width:${r.width}px`
    return at
  }
  const tick = () => {
    // (the note was closed, or the block deleted on another device)
    if (!block.isConnected || editor.isDestroyed) return end(false)
    if (moved) {
      if (scroller) {
        const r = scroller.getBoundingClientRect()
        // (the phone's keyboard can lie over the end of the page)
        const seen = window.visualViewport
        const bottom = Math.min(r.bottom, seen ? seen.offsetTop + seen.height : Infinity)
        if (y < r.top + EDGE) scroller.scrollTop -= Math.ceil((r.top + EDGE - y) / 4)
        else if (y > bottom - EDGE) scroller.scrollTop += Math.ceil((y - (bottom - EDGE)) / 4)
      }
      line.hidden = place() === null
    }
    frame = requestAnimationFrame(tick)
  }
  const end = (drop: boolean) => {
    if (done) return
    done = true
    cancelAnimationFrame(frame)
    const at = drop && moved && !editor.isDestroyed && editor.isEditable ? place() : null
    line.remove()
    delete block.dataset.carried
    const from = getPos()
    const tr = at === null || typeof from !== 'number' ? null : moveBlockTo(editor.state, from, at)
    if (!tr || at === null) return
    view.dispatch(tr)
    // (put down at the end of a folded section)
    openSection(view, tr.mapping.map(at, -1))
  }
  frame = requestAnimationFrame(tick)
  return {
    to: (toX, toY) => {
      ;[x, y] = [toX, toY]
      if (Math.hypot(x - x0, y - y0) > SLOP) moved = true
    },
    end,
  }
}

/**
 * Fingers on a block: its grip lifts it at once; where it has none (a folded tracker), hold it a
 * moment. (Touch events, not pointer events: only they can keep iOS from scrolling the page or
 * selecting text instead.)
 */
export function fingerDrag(block: HTMLElement, editor: Editor, getPos: () => number | undefined): () => void {
  let held: { id: number; x: number; y: number; timer?: ReturnType<typeof setTimeout>; carry: BlockCarry | null; moved: boolean } | null = null
  const stop = (drop: boolean) => {
    const h = held
    held = null
    if (!h) return
    clearTimeout(h.timer)
    h.carry?.end(drop)
  }
  const down = (e: TouchEvent) => {
    stop(false)
    const t = e.touches[0]
    const on = e.target instanceof Element ? e.target : null
    if (e.touches.length !== 1 || !on || !editor.isEditable) return
    const grip = on.closest('.block-grip')
    // (a pencil on a folded one may be writing)
    const writes = (t as Touch & { touchType?: string }).touchType === 'stylus' && settings.get().pencilInText === 'draw'
    if (!grip && (writes || !on.closest('.tk-closed, .tk-gone') || on.closest('.tk-gone button'))) return
    const h: NonNullable<typeof held> = { id: t.identifier, x: t.clientX, y: t.clientY, carry: null, moved: false }
    const lift = () => {
      if (!block.isConnected) return stop(false)
      navigator.vibrate?.(8)
      h.carry = carryBlock(editor, getPos, block, h.x, h.y, true)
    }
    held = h
    if (grip) {
      if (e.cancelable) e.preventDefault()
      lift()
    } else h.timer = setTimeout(lift, HOLD)
  }
  const move = (e: TouchEvent) => {
    if (!held) return
    const t = e.touches[0]
    if (e.touches.length !== 1 || t.identifier !== held.id) return stop(false)
    const far = Math.hypot(t.clientX - held.x, t.clientY - held.y) > SLOP
    if (!held.carry) return void (far && stop(false)) // scrolling
    if (e.cancelable) e.preventDefault()
    if (far) held.moved = true
    held.carry.to(t.clientX, t.clientY)
  }
  // (heard on the window, before anything in the note can keep it to itself, as lineBetween does)
  const up = (e: TouchEvent) => {
    // (letting go of one that was dragged isn't a tap on it; a slow tap still is)
    if (held?.moved && e.cancelable) e.preventDefault()
    stop(true)
  }
  const cancel = () => stop(false)
  // (Android's long press asks for a menu)
  const menu = (e: Event) => held && e.preventDefault()
  block.addEventListener('touchstart', down, { passive: false })
  block.addEventListener('touchmove', move, { passive: false })
  window.addEventListener('touchend', up, { capture: true, passive: false })
  window.addEventListener('touchcancel', cancel, true)
  block.addEventListener('contextmenu', menu)
  return () => {
    stop(false)
    block.removeEventListener('touchstart', down)
    block.removeEventListener('touchmove', move)
    window.removeEventListener('touchend', up, true)
    window.removeEventListener('touchcancel', cancel, true)
    block.removeEventListener('contextmenu', menu)
  }
}
