import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { PUT_AWAY_MARK } from '@nodaro/core'
import { holdCaretScroll, takesTyping } from '../lib/keyboard'
import type { PutAwayView } from '../lib/putAway'
import { keyboardPlaced } from '../lib/keyboardGlide'
import { calm } from '../lib/layers'
import { placeWithoutRoom, roomOf, setRoom, trimRoom } from '../lib/noteRoom'
import type { Place } from '../lib/scrollMemory'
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
  watch(scroller, back)
}

/** Calls `back` for a moment longer, as pictures and drawings can still change size – until you, or something else, scroll. */
function watch(scroller: HTMLElement, back: () => void) {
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
    if (!scroller.isConnected || performance.now() > until || keyboardPlaced()) return stop()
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

const placeOf = (el: Element | null | undefined) => (el?.isConnected && el.getClientRects().length ? el.getBoundingClientRect().top : null)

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
  // (hidden, in a to-do folded meanwhile: it has no place)
  const top = () => (view.isDestroyed ? null : placeOf(elementAt(view, pos())))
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

/**
 * The note is about to change from elsewhere (an AI writes under a to-do, your other device): what you're typing in,
 * or else the first line you see, stays where it is on the screen. Safari doesn't do that by itself: each line added
 * further up pushed the text down. Call what this returns once the note has changed.
 */
export function holdAcross(view: EditorView): (() => void) | null {
  const scroller = scrollerOf(view)
  if (!scroller) return null
  const box = scroller.getBoundingClientRect()
  const typing = document.activeElement
  let top: (() => number | null) | undefined
  if (takesTyping(typing) && !typing.isContentEditable && view.dom.contains(typing) && inSight(typing.getBoundingClientRect(), box)) {
    // (a to-do's box is made anew when its state changes: the new one, then)
    const id = typing.closest<HTMLElement>('.ai-chat')?.dataset.aiId
    top = () => placeOf(typing.isConnected || !id ? typing : view.dom.querySelector(`.ai-chat[data-ai-id="${CSS.escape(id)}"] textarea`))
  }
  if (!top) {
    const lines = staying(view.state.doc)
    const seen = (b: Block | undefined) => {
      const el = b && elementAt(view, b.pos)
      return !!el && inSight(el.getBoundingClientRect(), box)
    }
    const { head } = view.state.selection
    let i = view.hasFocus() ? lines.findIndex((b) => head >= b.pos && head <= b.pos + b.node.nodeSize) : -1
    if (!seen(lines[i])) {
      // (at the very top, what's new there is shown)
      if (scroller.scrollTop < 1) return null
      i = firstBelow(view, lines, box.top + EDGE)
      if (!seen(lines[i])) return null
    }
    top = follow(view, lines, i).top
  }
  const measure = top
  const was = measure()
  if (was === null) return null
  const back = () => {
    const now = measure()
    if (now !== null && Math.abs(now - was) >= 1) scroller.scrollTop += now - was
  }
  return () => {
    back()
    watch(scroller, back)
  }
}

/**
 * The cursor is about to go to `pos` (a tap), which can close a long reply it was in: the line it goes to stays where
 * it is. At once, before a frame is drawn without it. Call what this returns once it has moved.
 */
export function holdLine(view: EditorView, doc: PMNode, pos: number): (() => void) | null {
  const scroller = scrollerOf(view)
  const $pos = doc.resolve(pos)
  if (!scroller || !$pos.depth) return null
  const el = elementAt(view, $pos.before())
  const was = placeOf(el)
  if (!el || was === null || !inSight(el.getBoundingClientRect(), scroller.getBoundingClientRect())) return null
  return () => {
    const now = placeOf(el)
    if (now !== null && Math.abs(now - was) >= 1) scroller.scrollTop += now - was
  }
}

/** The first line that ends below `y` on the screen. Halving, not one by one: a note can have thousands. */
function firstBelow(view: EditorView, lines: Block[], y: number): number {
  let from = 0
  let to = lines.length
  while (from < to) {
    const middle = (from + to) >> 1
    // (hidden lines, in a folded to-do, have no place: the next one that has)
    let at = middle
    let r: DOMRect | undefined
    while (at < to && !(r = elementAt(view, lines[at].pos)?.getBoundingClientRect())?.height) at++
    if (at < to && r!.bottom <= y) from = at + 1
    else to = middle
  }
  while (from < lines.length && !elementAt(view, lines[from].pos)?.getBoundingClientRect().height) from++
  return from
}

/** A line's kind and text as a number: enough to tell it from the lines around it. */
function markOf(node: PMNode): number {
  let h = 0
  for (const c of `${node.type.name} ${node.textContent}`) h = (Math.imul(h, 31) + c.codePointAt(0)!) | 0
  return h
}

/** Which line a remembered place is at: the one with its text nearest to where it was, else the one there now; -1: none. */
export function lineOf(lines: Block[], place: Place): number {
  const { line, mark } = place
  if (line === undefined) return -1
  if (mark !== undefined)
    for (let d = 0; d < lines.length + line; d++)
      for (const i of [line - d, line + d]) if (lines[i] && markOf(lines[i].node) === mark) return i
  return line < lines.length ? line : -1
}

/** Reads where a note is scrolled to, for later (null: at the top; undefined: it isn't on the screen, so it can't tell). */
export function placeReader(view: EditorView, scroller: HTMLElement) {
  let doc: PMNode | null = null
  let lines: Block[] = []
  return (): Place | null | undefined => {
    if (view.isDestroyed || !scroller.isConnected || !scroller.clientHeight) return undefined
    if (scroller.scrollTop < 1) return null
    // (not at every scroll: a note can have thousands)
    if (view.state.doc !== doc) lines = staying((doc = view.state.doc))
    const y = placeWithoutRoom(scroller)
    const top = scroller.getBoundingClientRect().top
    // (in the empty space under the last line: by that one)
    const line = Math.min(firstBelow(view, lines, top + EDGE), lines.length - 1)
    const at = placeOf(elementAt(view, lines[line]?.pos ?? -1))
    return at === null ? { y } : { y: Math.max(1, y), line, off: Math.round(at - top), mark: markOf(lines[line].node) }
  }
}

/** how long a note just opened is kept at its place, as what's in it is drawn and loaded (ms) */
const OPENING = 5000

/**
 * Put a note just opened back at its place, and keep it there while it's drawn and its pictures load – until you, or
 * something else, scroll. Near its end it gets the room it had with the keyboard up (lib/noteRoom.ts), or it couldn't
 * go that far. Returns how to stop; `done`: it has stopped.
 */
export function returnTo(view: EditorView, scroller: HTMLElement, place: Place, done: () => void, elsewhere: () => boolean = () => false): () => void {
  const lines = staying(view.state.doc)
  const { top: lineTop } = follow(view, lines, lineOf(lines, place))
  const until = performance.now() + OPENING
  let left = scroller.scrollTop
  let height = scroller.scrollHeight
  let frame = 0
  let on = true
  let found = false
  const stop = () => {
    if (!on) return
    on = false
    cancelAnimationFrame(frame)
    EVENTS.forEach((e) => scroller.removeEventListener(e, stop, true))
    done()
  }
  const put = () => {
    const now = lineTop()
    // (the line was there, and is gone or changed by now: it stays where it is)
    const by = now === null ? (found ? 0 : place.y - scroller.scrollTop) : now - scroller.getBoundingClientRect().top - (place.off ?? 0)
    if (Math.abs(by) >= 1) {
      const to = scroller.scrollTop + by
      const missing = now === null ? 0 : to - (scroller.scrollHeight - scroller.clientHeight)
      if (missing > 0) setRoom(scroller, roomOf(scroller) + missing)
      scroller.scrollTop = to
    }
    found ||= now !== null
    // (drawn further by now: less room is needed)
    trimRoom(scroller)
    left = scroller.scrollTop
    height = scroller.scrollHeight
  }
  const step = () => {
    if (!on) return
    if (view.isDestroyed || !scroller.isConnected || performance.now() > until || keyboardPlaced() || elsewhere()) return stop()
    // (hidden, behind a book: nothing to go by yet)
    if (scroller.clientHeight) {
      if (scroller.scrollHeight === height && Math.abs(scroller.scrollTop - left) > 1) return stop()
      put()
    }
    frame = requestAnimationFrame(step)
  }
  EVENTS.forEach((e) => scroller.addEventListener(e, stop, { capture: true, passive: true }))
  if (scroller.clientHeight) put()
  frame = requestAnimationFrame(step)
  return stop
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
