import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { foldedSections, rememberFolds } from '../lib/sectionFolds'
import { placeAcross } from './keepPlace'

/**
 * Sections fold
 * =============
 *
 * A heading with something under it has a small arrow beside it. Folded, everything up to the next heading of
 * the same size (or a bigger one) is hidden. Nothing in the note changes: which sections are folded is kept on
 * this device (lib/sectionFolds.ts), and your other devices, prints and shared links show everything.
 *
 * Nothing is ever typed or deleted out of sight: a section opens as soon as the cursor is in it (so Enter at the
 * end of its heading opens it, with the new line under the heading), when something is added to it here, and while
 * a selection reaches into it. Backspace just below a folded section, and Delete at the end of its heading, only
 * open it. What leads to a place in the note (Contents, links, find) calls openSection() first.
 */

export interface Section {
  /** its heading's position */
  pos: number
  /** what's under it: from the heading's end to the next heading of its size, or the note's end */
  from: number
  to: number
  /** tells it from the note's other headings */
  key: string
  foldable: boolean
}

interface FoldState {
  sections: Section[]
  /** the positions of the folded ones' headings */
  folded: Set<number>
  /** folded ones whose heading isn't here (the note may still be coming in) */
  waiting: string[]
  /** folded, and really hidden now */
  shut: Section[]
  decos: DecorationSet
}

interface Meta {
  fold?: number
  open?: number[]
}

const key = new PluginKey<FoldState>('sectionFold')

/** The words as a number: the heading's text itself isn't kept. */
function hash(s: string): string {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

/** The note's own headings that have words (not those in a to-do or quote), and what's under each. */
export function sectionsIn(doc: PMNode): Section[] {
  const out: (Section & { level: number; index: number })[] = []
  const open: typeof out = []
  const seen = new Map<string, number>()
  const close = (level: number, pos: number) => {
    while (open.length && open[open.length - 1].level >= level) open.pop()!.to = pos
  }
  doc.forEach((node, pos, index) => {
    const blank = node.type.name === 'paragraph' && !node.content.size
    if (node.type.name !== 'heading') {
      if (!blank) for (const s of open) s.foldable = true
      return
    }
    const level = Number(node.attrs.level) || 1
    close(level, pos)
    for (const s of open) s.foldable = true
    const text = node.textContent.trim()
    if (!node.content.size) return
    const name = `${level}.${hash(text)}`
    const nth = seen.get(name) ?? 0
    seen.set(name, nth + 1)
    const s = { pos, from: pos + node.nodeSize, to: doc.content.size, key: nth ? `${name}.${nth}` : name, foldable: false, level, index }
    out.push(s)
    open.push(s)
  })
  // the note's title, with the whole note under it: nothing to fold
  if (out[0]?.index === 0 && out[0].to === doc.content.size) out[0].foldable = false
  return out.map(({ level: _l, index: _i, ...s }) => s)
}

const within = (s: Section, from: number, to: number) => from >= s.from && to <= s.to

/** the note's text came from elsewhere (your other device, the server, or the note being opened), not from you */
const fromElsewhere = (tr: Transaction) => {
  const meta = tr.getMeta(ySyncPluginKey)
  return Boolean(meta?.isChangeOrigin && !meta.isUndoRedoOperation)
}

const sizeOf = (k: string) => k.split('.')[0]

/** The folded sections again after the note changed. */
function follow(old: Pick<FoldState, 'sections' | 'folded' | 'waiting'>, before: PMNode, tr: Transaction | null, after: PMNode, sections: Section[]) {
  const at = new Map(sections.map((s) => [s.pos, s]))
  const named = new Map(sections.map((s) => [s.key, s]))
  const known = new Set(old.sections.map((s) => s.key))
  const folded = new Set<number>()
  const waiting: string[] = []
  // (a change from the sync, undo too, replaces the whole note: positions can't be followed through it)
  const whole = !tr || Boolean(tr.getMeta(ySyncPluginKey)?.isChangeOrigin)
  for (const was of old.sections) {
    if (!old.folded.has(was.pos)) continue
    let now: Section | undefined
    if (whole) now = named.get(was.key) ?? at.get(placeAcross(before, after, was.pos))
    else {
      now = at.get(tr.mapping.map(was.pos))
      // (Enter before its first letter: the heading is now the block after)
      if (!now && sections.length >= old.sections.length) now = named.get(was.key)
    }
    // another heading in its place (it was deleted, and the next one moved up), or its size changed, so that
    // other text would be hidden now: not folded
    if (now && now.key !== was.key && (known.has(now.key) || sizeOf(now.key) !== sizeOf(was.key))) continue
    if (now) folded.add(now.pos)
    else if (whole) waiting.push(was.key)
  }
  for (const k of old.waiting) {
    const now = whole ? named.get(k) : undefined
    if (now) folded.add(now.pos)
    else waiting.push(k)
  }
  return { folded, waiting }
}

function draw(doc: PMNode, sections: Section[], shut: Section[]): DecorationSet {
  const decos: Decoration[] = []
  const isShut = new Set(shut.map((s) => s.pos))
  for (const s of sections) {
    if (!s.foldable) continue
    const folded = isShut.has(s.pos)
    decos.push(
      Decoration.node(s.pos, s.from, { class: folded ? 'sec-head sec-shut' : 'sec-head' }),
      Decoration.widget(s.from - 1, arrow(folded), { side: 1, ignoreSelection: true, key: `section:${folded ? 'shut' : 'open'}`, stopEvent: () => true }),
    )
  }
  let end = 0
  for (const s of shut) {
    // (one in another that's folded: hidden already)
    if (s.from < end) continue
    end = s.to
    doc.nodesBetween(s.from, s.to, (node, pos) => {
      if (pos >= s.from) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'sec-hidden' }))
      return false
    })
  }
  return DecorationSet.create(doc, decos)
}

/** Which folded sections are hidden: not one a selection reaches into from outside, or you'd delete what you don't see. */
const shutNow = (sections: Section[], folded: Set<number>, sel: Selection) =>
  sections.filter((s) => s.foldable && folded.has(s.pos) && (within(s, sel.from, sel.to) || sel.to <= s.from || sel.from >= s.to))

const ARROW =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>'

const arrow = (shut: boolean) => (view: EditorView, getPos: () => number | undefined) => {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'sec-fold'
  b.contentEditable = 'false'
  b.title = shut ? 'Show what’s under this heading' : 'Hide what’s under this heading'
  b.setAttribute('aria-label', b.title)
  b.setAttribute('aria-expanded', String(!shut))
  b.innerHTML = ARROW
  const act = () => {
    const at = getPos()
    if (at === undefined) return
    const pos = view.state.doc.resolve(at).before(1)
    const s = key.getState(view.state)?.sections.find((x) => x.pos === pos)
    if (!s) return
    const { selection: sel, tr } = view.state
    if (shut) return view.dispatch(tr.setMeta(key, { open: [pos] } satisfies Meta))
    // the cursor or selection in what's about to be hidden: to the end of the heading
    if (sel.to > s.from && sel.from < s.to) tr.setSelection(TextSelection.create(tr.doc, s.from - 1))
    view.dispatch(tr.setMeta(key, { fold: pos } satisfies Meta))
  }
  b.addEventListener('mousedown', (e) => e.preventDefault())
  // on a phone the tap is handled here, so it doesn't put the cursor in the note (and bring up the keyboard)
  let start: { x: number; y: number } | null = null
  b.addEventListener('touchstart', (e) => (start = { x: e.touches[0].clientX, y: e.touches[0].clientY }), { passive: true })
  b.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0]
    // a scroll that ends on it isn't a tap
    if (!start || !t || Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) return
    if (e.cancelable) e.preventDefault()
    e.stopPropagation()
    act()
  })
  b.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    act()
  })
  return b
}

/** Is what's at `pos` hidden in a folded section? */
export const inFoldedSection = (state: EditorState, pos: number) => Boolean(key.getState(state)?.shut.some((s) => pos >= s.from && pos < s.to))

/** Before going to `pos`: open the folded sections it's in, and (`own`) the one it's the heading of. */
export function openSection(view: EditorView, pos: number, own = false) {
  const s = key.getState(view.state)
  if (!s?.folded.size) return
  const open = s.sections.filter((x) => s.folded.has(x.pos) && ((pos >= x.from && pos < x.to) || (own && x.pos === pos))).map((x) => x.pos)
  if (open.length) view.dispatch(view.state.tr.setMeta(key, { open } satisfies Meta).setMeta('addToHistory', false))
}

const SHOW = 'nodaro:show-section'

/** The same for something on the page that's in a note, before scrolling to it. */
export const openSectionAround = (el: Element | null | undefined) => void el?.closest('.sec-hidden')?.dispatchEvent(new CustomEvent(SHOW, { bubbles: true }))

/** The cursor keys go past a folded section; Backspace and Delete at its edge open it. */
function onKey(view: EditorView, e: KeyboardEvent): boolean {
  const { state } = view
  const { $from, empty } = state.selection
  const shut = key.getState(state)?.shut
  if (!shut?.length || !empty || e.isComposing || $from.depth !== 1 || $from.parent.type.name !== 'heading') return false
  const plain = !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
  const atStart = $from.parentOffset === 0
  const atEnd = $from.parentOffset === $from.parent.content.size
  const block = $from.before(1)
  const go = (sel: Selection | null) => {
    if (sel) view.dispatch(state.tr.setSelection(sel).scrollIntoView())
    return true
  }
  const open = (s: Section) => {
    view.dispatch(state.tr.setMeta(key, { open: [s.pos] } satisfies Meta).scrollIntoView())
    return true
  }
  const own = shut.find((s) => s.pos === block)
  if (own) {
    if (e.key === 'Delete' && atEnd) return open(own)
    if (plain && ((e.key === 'ArrowRight' && atEnd) || (e.key === 'ArrowDown' && view.endOfTextblock('down'))))
      return go(own.to < state.doc.content.size ? Selection.findFrom(state.doc.resolve(own.to), 1) : null)
  }
  // (the outermost that ends here: the one whose heading is seen)
  const above = shut.find((s) => s.to === block)
  if (above) {
    if (e.key === 'Backspace' && atStart) return open(above)
    if (plain && ((e.key === 'ArrowLeft' && atStart) || (e.key === 'ArrowUp' && view.endOfTextblock('up')))) return go(TextSelection.create(state.doc, above.from - 1))
  }
  return false
}

export function sectionFoldPlugin(noteId: string) {
  const make = (doc: PMNode, sel: Selection, rest: Pick<FoldState, 'sections' | 'folded' | 'waiting'>): FoldState => {
    const shut = shutNow(rest.sections, rest.folded, sel)
    return { ...rest, shut, decos: draw(doc, rest.sections, shut) }
  }
  return new Plugin<FoldState>({
    key,
    state: {
      init: (_, state) => {
        const sections = sectionsIn(state.doc)
        const start = { sections: [], folded: new Set<number>(), waiting: foldedSections(noteId) }
        return make(state.doc, state.selection, { sections, ...follow(start, state.doc, null, state.doc, sections) })
      },
      apply: (tr, old, before, state) => {
        const meta = tr.getMeta(key) as Meta | undefined
        if (!meta && !tr.docChanged && !tr.selectionSet) return old
        let { sections, folded, waiting } = old
        if (tr.docChanged) {
          sections = sectionsIn(state.doc)
          ;({ folded, waiting } = follow(old, before.doc, tr, state.doc, sections))
        }
        if (!folded.size && !meta && !tr.docChanged) return old
        folded = new Set(folded)
        if (meta?.fold !== undefined) folded.add(meta.fold)
        meta?.open?.forEach((p) => folded.delete(p))
        // (a change from elsewhere can throw the cursor to the note's end: that's not you going there)
        if (folded.size && !fromElsewhere(tr)) {
          const { from, to } = state.selection
          // a new block put here
          const start = tr.docChanged && state.doc.childCount > before.doc.childCount ? before.doc.content.findDiffStart(state.doc.content) : null
          const end = start === null ? 0 : Math.max(start, before.doc.content.findDiffEnd(state.doc.content)?.b ?? 0)
          for (const s of sections) if (within(s, from, to) || (start !== null && within(s, start, end))) folded.delete(s.pos)
        }
        if (!tr.docChanged) {
          const shut = shutNow(sections, folded, state.selection)
          if (shut.length === old.shut.length && shut.every((s, i) => s === old.shut[i])) return { ...old, folded }
        }
        return make(state.doc, state.selection, { sections, folded, waiting })
      },
    },
    props: {
      decorations: (state) => key.getState(state)?.decos,
      handleKeyDown: onKey,
    },
    view: (view) => {
      const keys = (state: EditorState) => {
        const s = key.getState(state)
        return s ? [...s.sections.filter((x) => s.folded.has(x.pos)).map((x) => x.key), ...s.waiting] : []
      }
      const show = (e: Event) => e.target instanceof Node && openSection(view, view.posAtDOM(e.target, 0, -1))
      view.dom.addEventListener(SHOW, show)
      let kept = keys(view.state).sort().join()
      return {
        update: (v, prev) => {
          if (key.getState(v.state) === key.getState(prev)) return
          const now = keys(v.state)
          const as = [...now].sort().join()
          if (as === kept) return
          kept = as
          rememberFolds(noteId, now)
        },
        destroy: () => view.dom.removeEventListener(SHOW, show),
      }
    },
  })
}

export const SectionFold = Extension.create<{ noteId: string }>({
  name: 'sectionFold',
  // (its keys before the editor's own)
  priority: 1000,
  addOptions: () => ({ noteId: '' }),
  addProseMirrorPlugins() {
    return [sectionFoldPlugin(this.options.noteId)]
  },
})
