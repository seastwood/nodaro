import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { PUT_AWAY_MARK } from '@nodaro/core'
import { holdCaretScroll } from '../lib/keyboard'
import type { PutAwayView } from '../lib/putAway'
import { calm } from '../lib/layers'
import { flashItem } from './itemFlash'

/**
 * Hold your place while the note changes
 * ======================================
 *
 * A to-do can be many screens long. Put away (or folded), everything after it moves up by that much,
 * and you'd be looking at some other part of the note. Here something you can see is kept where it is
 * on the screen: measured before the change, and scrolled back to it after – and for a moment longer,
 * as pictures and drawings can still change size.
 *
 * Putting to-dos away also shows it happen: they fade, the gap closes, and the to-do after (or before)
 * glows for a moment.
 */

const EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
/** Calls `then` once you scroll, tap or type yourself. Returns how to stop listening. */
function onYourMove(then: () => void) {
  EVENTS.forEach((e) => window.addEventListener(e, then, { capture: true, passive: true }))
  return () => EVENTS.forEach((e) => window.removeEventListener(e, then, true))
}

/** how long a changed note is watched for things still changing size (ms) */
const SETTLE = 1200

const scrollerOf = (view: EditorView) => view.dom.closest<HTMLElement>('.editor-scroll')

/** Make the change, keeping what `measure` measures (a place on the screen; null: it's gone) where it is – or at `y`. */
export function holdWhile(scroller: HTMLElement, measure: () => number | null, change: () => void, y = measure()) {
  change()
  if (y === null) return
  holdCaretScroll(SETTLE)
  const back = () => {
    const now = measure()
    if (now !== null && Math.abs(now - y) >= 1) scroller.scrollTop += now - y
  }
  back()
  let left = 0
  let height = 0
  const note = () => {
    left = scroller.scrollTop
    height = scroller.scrollHeight
  }
  note()
  const until = performance.now() + SETTLE
  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    unlisten()
  }
  const unlisten = onYourMove(stop)
  const check = () => {
    if (!scroller.isConnected || performance.now() > until) return stop()
    // scrolled by something else (a link, a controller), not moved by the note changing size
    if (scroller.scrollHeight === height && Math.abs(scroller.scrollTop - left) > 1) return stop()
    back()
    note()
    frame = requestAnimationFrame(check)
  }
  frame = requestAnimationFrame(check)
}

interface Block {
  node: PMNode
  pos: number
}

/**
 * The lines of the note that stay when the items at `leaving` go, in order: paragraphs, headings, pictures…
 * wherever they are nested. Not a "Put away" line: it's made anew.
 */
export function staying(doc: PMNode, leaving: number[] = []): Block[] {
  const out: Block[] = []
  const gone = new Set(leaving)
  doc.descendants((node, pos) => {
    if (gone.has(pos)) return false
    if (!node.isTextblock && !node.isAtom) return true
    if (!node.textContent.startsWith(PUT_AWAY_MARK)) out.push({ node, pos })
    return false
  })
  return out
}

/**
 * Which of `after` is `before[i]`; -1: it's gone. The sync makes every line anew, and lines can be alike (empty
 * ones), so it goes by their order: the same from the start, or from the end, else the next one like it.
 */
export function sameLine(before: Block[], i: number, after: Block[]): number {
  const alike = (a: number, b: number) => before[a].node.eq(after[b].node)
  const [n, m] = [before.length, after.length]
  let start = 0
  while (start < n && start < m && alike(start, start)) start++
  if (i < start) return i
  let end = 0
  while (end < n - start && end < m - start && alike(n - 1 - end, m - 1 - end)) end++
  if (i >= n - end) return m - (n - i)
  let from = start
  for (let k = start; k <= i; k++) {
    let at = from
    while (at < m - end && !alike(k, at)) at++
    const found = at < m - end
    if (k === i) return found ? at : -1
    if (found) from = at + 1
  }
  return -1
}

const elementAt = (view: EditorView, pos: number) => {
  const el = pos < 0 ? null : view.nodeDOM(pos)
  return el instanceof HTMLElement ? el : null
}

/** Follows a line of the note as the note changes: `pos` now (-1: gone), and the `top` of it on the screen. */
function follow(view: EditorView, lines: Block[], i: number) {
  let doc = view.state.doc
  const pos = () => {
    // (the element can be used again for another line: looked up anew after each change)
    if (view.state.doc !== doc && i >= 0) {
      doc = view.state.doc
      const now = staying(doc)
      i = sameLine(lines, i, now)
      lines = now
    }
    return i < 0 ? -1 : lines[i].pos
  }
  const top = () => (view.isDestroyed ? null : (elementAt(view, pos())?.getBoundingClientRect().top ?? null))
  return { pos, top }
}

/** What's on the screen of the note: a sliver at an edge doesn't count. */
const EDGE = 8
const inSight = (r: DOMRect, box: DOMRect) => r.height > 0 && r.bottom > box.top + EDGE && r.top < box.bottom - EDGE

/** Change the note, keeping the first line you see in it in place (one that stays, when the items at `leaving` go). */
function changeInPlace(editor: Editor, change: () => void, leaving: number[] = []) {
  const view = editor.isDestroyed ? null : editor.view
  const scroller = view && scrollerOf(view)
  if (!view || !scroller) return change()
  const box = scroller.getBoundingClientRect()
  const lines = staying(view.state.doc, leaving)
  const first = lines.findIndex((b) => {
    const el = elementAt(view, b.pos)
    return el && inSight(el.getBoundingClientRect(), box)
  })
  holdWhile(scroller, first >= 0 ? follow(view, lines, first).top : () => null, change)
}

/** The to-do or list item a line is in; the line itself, when it's in none. */
function itemAround(doc: PMNode, pos: number) {
  const $at = doc.resolve(pos)
  for (let d = $at.depth; d > 0; d--) if (/Item$/.test($at.node(d).type.name)) return $at.before(d)
  return pos
}

const FADE = 130
const CLOSE = 220
const ease = (t: number) => 1 - Math.pow(1 - t, 3)

/**
 * Put these to-dos away in sight: they fade, the gap closes, `change` takes them out of the note, and the
 * to-do after (or before) glows. When `change` takes nothing out, or fails, they show again.
 */
async function leaveInPlace(editor: Editor, ids: string[], change: () => void) {
  const view = editor.isDestroyed ? null : editor.view
  const scroller = view && scrollerOf(view)
  if (!view || !scroller) return change()

  const want = new Set(ids)
  const doc = view.state.doc
  const leaving: number[] = []
  doc.descendants((n, pos) => {
    if (n.type.name !== 'taskItem' || !want.has(n.attrs.aiId as string) || !/^(done|dropped)$/.test(String(n.attrs.aiStatus))) return !n.isTextblock
    leaving.push(pos)
    return false
  })
  const box = scroller.getBoundingClientRect()
  const cards = leaving.flatMap((pos) => {
    const el = elementAt(view, pos)
    const rect = el?.getBoundingClientRect()
    return el && rect && inSight(rect, box) ? [{ el, rect, pos }] : []
  })
  const blocks = staying(doc, leaving)
  // none of them on the screen: nothing to show, only your place to keep
  if (!cards.length) return changeInPlace(editor, change, leaving)

  const measured = blocks.flatMap((b, i) => {
    const rect = elementAt(view, b.pos)?.getBoundingClientRect()
    return rect?.height ? [{ ...b, i, rect }] : []
  })
  const seen = measured.filter((b) => inSight(b.rect, box))
  const [first, last] = [cards[0].pos, cards[cards.length - 1].pos]
  const before = measured.filter((b) => b.pos < first).at(-1)
  const next = measured.find((b) => b.pos > first) ?? before
  /*
   * What the rest moves around. Something before them on the screen stays put, and what's after comes up to it.
   * Else what's after stays put (not lower than the middle: it's where you go on). When they fill the screen,
   * what's after comes up to the middle – or what's before comes down to it, when they're the last.
   */
  const middle = box.top + box.height / 2
  let hold = seen.find((b) => b.pos < first)
  let from = hold?.rect.top ?? 0
  let to = from
  if (!hold && (hold = seen[0])) {
    from = hold.rect.top
    to = Math.min(from, middle)
  } else if (!hold && (hold = measured.find((b) => b.pos > last))) {
    from = box.bottom
    to = middle
  } else if (!hold && (hold = before)) {
    from = box.top - hold.rect.height
    to = middle - hold.rect.height
  }
  const top = hold ? follow(view, blocks, hold.i).top : () => null
  const glow = next && follow(view, blocks, next.i)
  const place = (y: number) => {
    const now = top()
    if (now !== null && Math.abs(now - y) >= 0.5) scroller.scrollTop += now - y
  }

  let yours = false
  const unlisten = onYourMove(() => (yours = true))
  const moves: Animation[] = []
  let changed = false
  try {
    const still = calm() || document.hidden || typeof cards[0].el.animate !== 'function'
    if (!still) {
      holdCaretScroll(FADE + CLOSE + SETTLE)
      moves.push(...cards.map(({ el }) => el.animate({ opacity: [1, 0] }, { duration: FADE, easing: 'ease-out', fill: 'forwards' })))
      await frames(FADE, () => {})
      // unseen now: the parts off the screen go at once, the rest closes up
      for (const { el, rect } of cards) {
        const s = getComputedStyle(el)
        const off = rect.height - (Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top))
        const margin = parseFloat(s.marginBottom) || 0
        moves.push(
          el.animate(
            [
              { height: `${Math.max(0, parseFloat(s.height) - off)}px`, minHeight: 0, clipPath: 'inset(0)', overflow: 'hidden' },
              { height: 0, minHeight: 0, paddingTop: 0, paddingBottom: 0, borderTopWidth: 0, borderBottomWidth: 0, marginTop: 0, marginBottom: `${-margin}px`, clipPath: 'inset(0)', overflow: 'hidden' },
            ],
            { duration: CLOSE, easing: 'cubic-bezier(0.33, 1, 0.68, 1)', fill: 'forwards' },
          ),
        )
      }
      if (!yours) place(from)
      await frames(CLOSE, (t) => !yours && place(from + (to - from) * ease(t)))
    }
    if (view.isDestroyed) {
      changed = true
      return change()
    }
    const go = () => {
      changed = true
      change()
      // (the editor may use a put-away to-do's element for the one after it)
      moves.forEach((m) => m.cancel())
    }
    // (without the animation: straight to where it would have ended)
    if (still && hold) holdWhile(scroller, top, go, to)
    else holdWhile(scroller, top, go)
    const at = glow?.pos() ?? -1
    if (at >= 0) flashItem(view, itemAround(view.state.doc, at))
  } finally {
    unlisten()
    moves.forEach((m) => m.cancel())
    if (!changed) change()
  }
}

/** Calls `step` each frame with how far along it is (0–1), for `ms`; also ends when no frames are drawn (the app in the background). */
function frames(ms: number, step: (t: number) => void): Promise<void> {
  return new Promise((done) => {
    const start = performance.now()
    let frame = 0
    const end = () => {
      cancelAnimationFrame(frame)
      clearTimeout(late)
      done()
    }
    const late = setTimeout(end, ms + 300)
    const tick = () => {
      const t = Math.min(1, (performance.now() - start) / ms)
      step(t)
      if (t < 1) frame = requestAnimationFrame(tick)
      else end()
    }
    frame = requestAnimationFrame(tick)
  })
}

/** This editor, for putting to-dos away from its note (lib/putAway.ts). */
export const putAwayView = (editor: Editor): PutAwayView => ({
  leave: (ids, change) => leaveInPlace(editor, ids, change),
  keep: (change) => changeInPlace(editor, change),
})
