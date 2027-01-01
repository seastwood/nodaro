import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { drawnAs, type DrawnKind } from '@nodaro/core'
import type { Colored } from '../lib/codeColors'
import { colorsNow, draw, drawnNow, isDark, loadColors, type Drawn } from '../lib/codeDraw'

/**
 * Code blocks with a language
 * ===========================
 *
 * A block marked "math" or "mermaid" shows as its formula or diagram; any other language gives the
 * code its colours. The note only has an ordinary code block with a language: all of this is drawn
 * over it, so an older app shows (and keeps) the text.
 *
 * A tap on the picture shows the text, with the picture under it to see what you're changing; a tap
 * on that picture, or going elsewhere in the note, hides the text again. Text that can't be drawn
 * always shows, with what's wrong with it.
 *
 * The picture sits inside the block (its letters get no size), so the block is still there for
 * everything that measures blocks: moving them, folding sections, taps between blocks.
 */

/** The languages to choose from: what's kept in the note, and its name. */
export const LANGUAGES: [value: string, name: string][] = [
  ['', 'Plain text'],
  ['math', 'Formula'],
  ['mermaid', 'Diagram'],
  ['bash', 'Shell'],
  ['c', 'C'],
  ['cpp', 'C++'],
  ['csharp', 'C#'],
  ['css', 'CSS'],
  ['diff', 'Diff'],
  ['dockerfile', 'Dockerfile'],
  ['go', 'Go'],
  ['html', 'HTML'],
  ['java', 'Java'],
  ['javascript', 'JavaScript'],
  ['json', 'JSON'],
  ['kotlin', 'Kotlin'],
  ['latex', 'LaTeX'],
  ['lua', 'Lua'],
  ['markdown', 'Markdown'],
  ['php', 'PHP'],
  ['powershell', 'PowerShell'],
  ['python', 'Python'],
  ['ruby', 'Ruby'],
  ['rust', 'Rust'],
  ['sql', 'SQL'],
  ['swift', 'Swift'],
  ['toml', 'TOML'],
  ['typescript', 'TypeScript'],
  ['xml', 'XML'],
  ['yaml', 'YAML'],
]

interface Block {
  /** stays the same while the note changes around it */
  id: number
  pos: number
  size: number
  text: string
  language: string
  kind: DrawnKind | null
  /** the last picture of it: shown while the next one is being drawn */
  last: Drawn | null
  /** what its text is drawn as, or its colours: kept with the block, however many there are in the note */
  made: { text: string; dark: boolean; d: Drawn } | null
  colors: { text: string; language: string; c: Colored[] } | null
}
interface State {
  blocks: Block[]
  decorations: DecorationSet
  /** the block the cursor is in */
  at: number | null
  /** its text was hidden again with the cursor still in it */
  shut: number | null
  /** their text shows without the cursor in them (a read-only note) */
  open: ReadonlySet<number>
  /** something was found in its text, which shows until the next thing is found */
  found: number | null
}
type Order = { open?: number; shut?: number; found?: number | null; redraw?: true }

const key = new PluginKey<State>('codeBlocks')
let nextId = 1

function blocksIn(doc: PMNode, before: Block[], tr: Transaction | null): Block[] {
  const found: Omit<Block, 'id' | 'last' | 'made' | 'colors'>[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      const language = typeof node.attrs.language === 'string' ? node.attrs.language : ''
      const text = node.textContent
      found.push({ pos, size: node.nodeSize, text, language, kind: text.trim() ? drawnAs(language) : null })
    }
    return !node.isTextblock
  })
  if (!found.length) return []
  // which one is which: by where it went, or (a change from elsewhere rebuilds the note) by its text
  const left = new Set(before)
  const was = new Map<number, Block>()
  for (const b of before) {
    const to = tr ? tr.mapping.mapResult(b.pos) : { pos: b.pos, deleted: false }
    if (!to.deleted && !was.has(to.pos)) was.set(to.pos, b)
  }
  const same = found.map((f) => {
    const b = was.get(f.pos)
    if (!b || !left.has(b)) return null
    left.delete(b)
    return b
  })
  found.forEach((f, i) => {
    if (same[i]) return
    const b = [...left].find((x) => x.text === f.text && x.language === f.language)
    if (b) (left.delete(b), (same[i] = b))
  })
  // (and one whose text was changed there: by its order, when none came or went)
  const rest = [...left]
  const fresh = found.flatMap((f, i) => (same[i] ? [] : [i]))
  if (rest.length === fresh.length && fresh.every((i, n) => found[i].language === rest[n].language)) fresh.forEach((i, n) => (same[i] = rest[n]))
  return found.map((f, i) => {
    const b = same[i]
    return { ...f, id: b?.id ?? nextId++, last: b?.kind === f.kind ? (b?.last ?? null) : null, made: b?.kind === f.kind ? (b?.made ?? null) : null, colors: b?.colors ?? null }
  })
}

/** what the block's text is drawn as; null: that's still to be done */
function drawnOf(b: Block, dark: boolean): Drawn | null {
  if (b.made?.text === b.text && b.made.dark === dark) return b.made.d
  const d = drawnNow(b.kind!, b.text, dark)
  if (d) b.made = { text: b.text, dark, d }
  return d
}
function colorsOf(b: Block): Colored[] | null {
  if (b.colors?.text === b.text && b.colors.language === b.language) return b.colors.c
  const c = colorsNow(b.language, b.text)
  if (c) b.colors = { text: b.text, language: b.language, c }
  return c
}

/** the block both ends of the selection are in */
function cursorIn(state: { selection: EditorState['selection'] }, blocks: Block[]): number | null {
  const { from, to } = state.selection
  return blocks.find((b) => from > b.pos && to < b.pos + b.size)?.id ?? null
}

function picture(view: EditorView, id: number, kind: DrawnKind, d: Drawn, under: boolean): HTMLElement {
  const el = document.createElement('div')
  el.contentEditable = 'false'
  el.className = `code-picture ${kind === 'math' ? 'is-formula' : 'is-diagram'}${under ? ' under' : ''}`
  if ('error' in d) {
    el.classList.add('wrong')
    el.textContent = `${kind === 'math' ? 'This formula' : 'This diagram'} can’t be drawn yet: ${d.error}`
    return el
  }
  // (KaTeX's own output, made without anything it would have to trust: core/draw.ts)
  if ('html' in d) el.innerHTML = d.html
  else {
    // a picture, not part of the page: nothing in it can run or be fetched
    const img = document.createElement('img')
    img.src = d.url
    img.width = d.width
    img.height = d.height
    img.alt = 'Diagram'
    img.draggable = false
    el.append(img)
  }
  el.title = under ? 'Tap to hide the text' : 'Tap to show its text'
  el.addEventListener('mousedown', (e) => e.preventDefault())
  el.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (under) hideText(view, id)
    else showText(view, id)
  })
  return el
}

function showText(view: EditorView, id: number) {
  const b = key.getState(view.state)?.blocks.find((x) => x.id === id)
  if (!b) return
  if (!view.editable) return view.dispatch(view.state.tr.setMeta(key, { open: id } satisfies Order))
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, b.pos + b.size - 1)))
  view.focus()
}
function hideText(view: EditorView, id: number) {
  view.dispatch(view.state.tr.setMeta(key, { shut: id } satisfies Order))
  // (the cursor is in text that's hidden now: what's typed next mustn't go there)
  if (key.getState(view.state)?.at === id) view.dom.blur()
}

/** Show the text at `pos` when it's hidden behind its formula or diagram. */
export function showCode(view: EditorView, pos: number) {
  const s = key.getState(view.state)
  const b = s?.blocks.find((x) => x.kind && pos > x.pos && pos < x.pos + x.size)
  if (s && s.found !== (b?.id ?? null)) view.dispatch(view.state.tr.setMeta(key, { found: b?.id ?? null } satisfies Order))
}

function languagePicker(view: EditorView, id: number, language: string): HTMLElement {
  const select = document.createElement('select')
  select.className = 'code-lang'
  select.contentEditable = 'false'
  select.setAttribute('aria-label', 'Language of this code')
  select.title = 'Language: gives the code its colours, or shows it as a formula or diagram'
  const known = LANGUAGES.some(([v]) => v === language.toLowerCase())
  for (const [value, name] of known ? LANGUAGES : [...LANGUAGES, [language, language] as [string, string]]) select.add(new Option(name, value))
  select.value = known ? language.toLowerCase() : language
  select.addEventListener('change', () => {
    const b = key.getState(view.state)?.blocks.find((x) => x.id === id)
    const node = b && view.state.doc.nodeAt(b.pos)
    if (!b || node?.type.name !== 'codeBlock' || !view.editable) return
    view.dispatch(view.state.tr.setNodeMarkup(b.pos, undefined, { ...node.attrs, language: select.value || null }))
    view.focus()
  })
  return select
}

function decorate(doc: PMNode, s: Omit<State, 'decorations'>, editable: boolean): DecorationSet {
  const out: Decoration[] = []
  const dark = s.blocks.some((b) => b.kind) && isDark()
  for (const b of s.blocks) {
    const end = b.pos + b.size
    const inside = s.at === b.id && editable
    if (b.kind) {
      const now = drawnOf(b, dark)
      if (now && !('error' in now)) b.last = now
      const d = now ?? b.last
      const wrong = Boolean(d && 'error' in d)
      const text = !d || wrong || s.open.has(b.id) || s.found === b.id || (inside && s.shut !== b.id)
      if (d) {
        const { id, kind } = b
        const what = 'error' in d ? d.error : 'html' in d ? d.html : d.url
        // (a widget is made anew when its key changes: the whole of what it shows is in it)
        const spec = { side: -2, ignoreSelection: true, stopEvent: () => true, key: `${text ? 'under' : 'for'} ${id} ${what}` }
        out.push(Decoration.widget(text ? end : b.pos + 1, (view) => picture(view, id, kind, d, text), spec))
      }
      if (!text) {
        out.push(Decoration.node(b.pos, end, { class: 'code-drawn' }))
        continue
      }
    } else for (const c of colorsOf(b) ?? []) out.push(Decoration.inline(b.pos + 1 + c.from, b.pos + 1 + c.to, { class: c.cls }))
    if (!editable) continue
    const { id, language } = b
    out.push(Decoration.widget(b.pos + 1, (view) => languagePicker(view, id, language), { side: -1, ignoreSelection: true, stopEvent: () => true, key: `language ${id} ${language}` }))
    if (inside) out.push(Decoration.node(b.pos, end, { class: 'code-here' }))
  }
  return DecorationSet.create(doc, out)
}

export const CodeBlocks = Extension.create({
  name: 'codeBlocks',
  addProseMirrorPlugins() {
    const { editor } = this
    const made = (doc: PMNode, s: Omit<State, 'decorations'>): State => ({ ...s, decorations: decorate(doc, s, editor.isEditable) })
    return [
      new Plugin<State>({
        key,
        state: {
          init: (_, state) => {
            const blocks = blocksIn(state.doc, [], null)
            return made(state.doc, { blocks, at: null, shut: null, open: new Set(), found: null })
          },
          apply(tr, old) {
            const order = tr.getMeta(key) as Order | undefined
            if (!tr.docChanged && !tr.selectionSet && !order) return old
            const blocks = tr.docChanged ? blocksIn(tr.doc, old.blocks, tr) : old.blocks
            if (!blocks.length && !old.blocks.length) return old
            const at = cursorIn(tr, blocks)
            let { shut, open, found } = old
            // the cursor went there again, or something was typed (not: the note changed from elsewhere)
            if (at !== shut || (tr.selectionSet && !tr.getMeta(ySyncPluginKey))) shut = null
            // (the cursor went elsewhere: what was found there is done with)
            if (at !== found && tr.selectionSet && !tr.getMeta(ySyncPluginKey)) found = null
            if (order?.open !== undefined) open = new Set([...open, order.open])
            if (order?.found !== undefined) found = order.found
            if (order?.shut !== undefined) {
              shut = order.shut
              if (found === shut) found = null
              open = new Set([...open].filter((id) => id !== order.shut))
            }
            if (!tr.docChanged && !order && at === old.at && shut === old.shut && found === old.found) return old
            return made(tr.doc, { blocks, at, shut, open, found })
          },
        },
        props: {
          decorations(state) {
            return this.getState(state)?.decorations
          },
        },
        view(view) {
          let gone = false
          let timer: ReturnType<typeof setTimeout> | undefined
          const asked = new Set<string>()
          const redraw = () => {
            if (!gone) view.dispatch(view.state.tr.setMeta(key, { redraw: true } satisfies Order).setMeta('addToHistory', false))
          }
          /** draws and colours what isn't yet */
          const check = () => {
            clearTimeout(timer)
            const s = key.getState(view.state)
            if (!s) return
            const dark = isDark()
            const todo = s.blocks.filter((b) => b.kind && !drawnOf(b, dark))
            const go = () => {
              for (const b of todo) {
                const k = `${dark} ${b.kind} ${b.text}`
                if (asked.has(k)) continue
                asked.add(k)
                void draw(b.kind!, b.text, dark).then((d) => {
                  asked.delete(k)
                  for (const x of key.getState(view.state)?.blocks ?? []) if (x.kind === b.kind && x.text === b.text) x.made = { text: b.text, dark, d }
                  redraw()
                })
              }
            }
            // (while you type: once you pause)
            if (todo.some((b) => !b.last)) go()
            else if (todo.length) timer = setTimeout(go, 250)
            for (const b of s.blocks)
              if (!b.kind && b.language && colorsOf(b) === null && !asked.has(`code ${b.language}`)) {
                asked.add(`code ${b.language}`)
                void loadColors(b.language).then(redraw)
              }
          }
          const theme = new MutationObserver(() => {
            if (key.getState(view.state)?.blocks.some((b) => b.kind === 'mermaid')) (redraw(), check())
          })
          theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
          check()
          return {
            update: (_view, before) => {
              if (key.getState(before) !== key.getState(view.state)) check()
            },
            destroy: () => {
              gone = true
              clearTimeout(timer)
              theme.disconnect()
            },
          }
        },
      }),
    ]
  },
})

const SAMPLES: Record<DrawnKind, string> = {
  math: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
  mermaid: 'flowchart TD\n  A[Start] --> B{Ready?}\n  B -->|Yes| C[Go]\n  B -->|No| A',
}

/** A new formula or diagram where the cursor is: an example, selected so that typing replaces it. */
export function insertDrawn(editor: Editor, kind: DrawnKind) {
  const { state, view } = editor
  const { codeBlock, paragraph } = state.schema.nodes
  const block = codeBlock.create({ language: kind }, state.schema.text(SAMPLES[kind]))
  const { $to } = state.selection
  // (on an empty line: in its place, but the first line is the note's title)
  const empty = $to.depth > 0 && $to.parent.type === paragraph && !$to.parent.content.size && $to.before() > 0
  let depth = $to.depth
  const fits = (d: number, over: boolean) => $to.node(d - 1).canReplaceWith($to.index(d - 1) + (over ? 0 : 1), $to.index(d - 1) + 1, codeBlock)
  const over = depth > 0 && empty && fits(depth, true)
  while (!over && depth > 1 && !fits(depth, false)) depth--
  const at = depth === 0 ? $to.pos : over ? $to.before(depth) : $to.after(depth)
  const tr = state.tr.replaceWith(at, over ? $to.after(depth) : at, block)
  // something to go on writing in after it
  const after = tr.doc.resolve(at + block.nodeSize)
  if (!after.nodeAfter && after.parent.canReplaceWith(after.index(), after.index(), paragraph)) tr.insert(after.pos, paragraph.create())
  tr.setSelection(TextSelection.create(tr.doc, at + 1, at + block.nodeSize - 1)).scrollIntoView()
  view.dispatch(tr)
  view.focus()
}
