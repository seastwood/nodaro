import * as Y from 'yjs'
import { BOOKS_FIELD } from './bookNote'
import { CANVAS_FIELD } from './canvas'
import { keepMemory, withMemory } from './decks'
import { readCards, resetCards, writeCards, type Flashcard } from './flashcards'
import { FIELDS_FIELD } from './noteFields'
import { buildBlock, codeOf, markAttrs, ownIdOf, rawNote, unpackNote, type PackNode, type PackNote } from './packages'
import { readQuestions } from './quiz'
import { SCENE_FIELD } from './scene'
import { BOOK_INK, CONTENT_FIELD, DRAWINGS_FIELD, TRANSCRIPTS_FIELD, getFolders } from './schema'

/**
 * A newer version of a package, put in the folder made from the older one
 * ======================================================================
 *
 * (web: lib/packageUpdate.ts decides per note and does it.)
 *
 * An imported folder remembers, for each note, which note of the package it came from, a mark of that note as
 * the package had it, and a mark of it as it was made here. So an update can tell what the author changed (the
 * package's mark is another one) and what you did (the note's own mark is). A mark leaves out your progress –
 * ticks, card schedules, quiz results, repeating dates moved on – and what the app fills in by itself.
 *
 * A note only the author changed gets the new text, with your progress carried over (`withProgress`). One you
 * changed is never touched.
 */

// --- what's kept of where it came from ------------------------------------------------

export interface PackNoteFrom {
  /** the note here */
  id: string
  /** the mark of the package's note this one is up to date with */
  theirs: string
  /** the mark of the note here, as it was made or last updated */
  mine: string
  /** you had changed yours: the author's newer version, put beside it */
  beside?: { id: string; mine: string }
}
export interface PackFolderFrom {
  id: string
  /** what it was called in the package */
  name: string
}
type Part = 'notes' | 'folders' | 'trackers' | 'files'
type PartOf = { notes: PackNoteFrom; folders: PackFolderFrom; trackers: string; files: string }

const FROM = 'pack'

/** Where a folder came from. Kept in maps of their own, so each note's line is written along with the note. */
export class PackFrom {
  private constructor(private m: Y.Map<unknown>) {}

  static of(ws: Y.Doc, folderId: string): PackFrom | null {
    const m = getFolders(ws).get(folderId)?.get(FROM)
    return m instanceof Y.Map ? new PackFrom(m as Y.Map<unknown>) : null
  }
  static start(ws: Y.Doc, folderId: string, pack: string): PackFrom {
    const m = new Y.Map<unknown>()
    ws.transact(() => {
      m.set('id', pack)
      for (const k of ['notes', 'folders', 'trackers', 'files']) m.set(k, new Y.Map())
      getFolders(ws).get(folderId)!.set(FROM, m)
    })
    return new PackFrom(m)
  }
  /** The package: the id of the folder it was made of, which every version of it has. */
  get id() {
    return String(this.m.get('id') ?? '')
  }
  /** when the version this is up to date with was made (0: not all of it is in yet) */
  get made() {
    return Number(this.m.get('made') ?? 0)
  }
  set made(at: number) {
    this.m.set('made', at)
  }
  private part<K extends Part>(k: K): Y.Map<PartOf[K]> | null {
    const m = this.m.get(k)
    return m instanceof Y.Map ? (m as Y.Map<PartOf[K]>) : null
  }
  get<K extends Part>(k: K, id: string): PartOf[K] | undefined {
    return this.part(k)?.get(id)
  }
  set<K extends Part>(k: K, id: string, v: PartOf[K]) {
    this.part(k)?.set(id, v)
  }
  all<K extends Part>(k: K): [string, PartOf[K]][] {
    return [...(this.part(k)?.entries() ?? [])]
  }
}

// --- marks ----------------------------------------------------------------------------

type Obj = Record<string, unknown>
type Raw = { t?: unknown; a?: unknown; c?: unknown; x?: unknown }
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])

/** The same text for the same value, in whatever order its keys are. */
function plainText(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => y !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? ''
}

/** Progress, and how it's shown. */
const NOT_MARKED = new Set(['checked', 'aiId', 'folded', 'tries'])
/** What the editor writes when nothing is set. */
const unset = (k: string, v: unknown) => v === null || v === undefined || v === '' || v === false || v === 0 || v === '[]' || (v === 1 && /^(colspan|rowspan|start)$/.test(k)) || (k === 'shape' && v === 'square')

const repeats = (n: Raw): boolean => n.t === 'dueDate' && Boolean(obj(n.a).repeat)
const has = (n: Raw, what: (n: Raw) => boolean): boolean => list(n.c).some((c) => what(c) || (c.t !== 'taskItem' && has(c, what)))

function plainNodes(nodes: unknown, inTask = false): unknown[] {
  const out: unknown[] = []
  let words: [string, string][] | null = null
  for (const n of list(nodes)) {
    if (Array.isArray(n.x)) {
      if (!words) out.push({ x: (words = []) })
      for (const [s, marks] of n.x as [unknown, unknown?][]) {
        const m = plainText(Object.fromEntries(Object.entries(obj(marks)).filter(([, v]) => v !== null).map(([k, v]) => [k, markAttrs(k, v === true ? {} : v)])))
        const last = words.at(-1)
        if (last?.[1] === m) last[0] += String(s)
        else words.push([String(s), m])
      }
      continue
    }
    words = null
    const t = String(n.t)
    const a: Obj = {}
    for (const [k, v] of Object.entries(obj(n.a))) {
      if (NOT_MARKED.has(k) || unset(k, v) || k === ownIdOf(t)) continue
      // (the app keeps these in step with what they name)
      if ((t === 'noteLink' && k === 'title') || (t === 'tracker' && k === 'name')) continue
      // (a repeating to-do that's done moves on to its next date)
      if ((t === 'dueDate' && k === 'date' && inTask && repeats(n)) || (t === 'taskItem' && k === 'start' && has(n, repeats))) continue
      if (t === 'flashcards' && k === 'cards') a.cards = resetCards(readCards(v)).map(({ id: _id, src: _src, ...c }) => c)
      else if (t === 'flashcards' && k === 'quiz') a.quiz = readQuestions(v).map(({ id: _id, src: _src, ...q }) => q)
      else a[k] = v
    }
    out.push({ t, a, c: plainNodes(n.c, inTask || t === 'taskItem') })
  }
  // (words with nothing in them; and the empty line the editor keeps at the end)
  return out.filter((n) => !(n as { x?: unknown[] }).x || (n as { x: [string][] }).x.some(([s]) => s))
}

/**
 * A note's mark: another one as soon as anything in it was changed besides progress. Marks are kept in people's
 * folders, so making them differently makes every imported note look changed by hand.
 */
export function noteMark(note: Y.Doc | PackNote): string {
  const raw = note instanceof Y.Doc ? rawNote(note) : note
  const content = plainNodes(raw.content) as { t?: string; c?: unknown[] }[]
  while (content.at(-1)?.t === 'paragraph' && !content.at(-1)!.c?.length) content.pop()
  const some = (m: unknown) => Object.fromEntries(Object.entries(obj(m)).filter(([k, v]) => !k.startsWith(BOOK_INK) && !k.startsWith(`frames:${BOOK_INK}`) && !(Array.isArray(v) && !v.length)))
  return codeOf(plainText([content, some(raw.ink), some(raw.drawings), some(raw.canvas), obj(raw.scene), obj(raw.fields)]))
}

// --- your progress, in the new version --------------------------------------------------

type Block = Extract<PackNode, { t: string }>
const isBlock = (n: PackNode): n is Block => 't' in n

/** Which of `old` each of `now` is: with the same id, else the same words, else (between two that are) the one in the same place that reads much like it. */
function pairUp<T extends { id?: string; text: string }>(old: T[], now: T[]): Map<T, T> {
  const out = new Map<T, T>()
  const used = new Set<T>()
  const take = (n: T, o: T | undefined) => o && (out.set(n, o), used.add(o))
  for (const n of now) if (n.id) take(n, old.find((o) => o.id === n.id && !used.has(o)))
  const byText = new Map<string, T[]>()
  for (const o of old) if (!used.has(o)) byText.set(o.text, [...(byText.get(o.text) ?? []), o])
  for (const n of now) if (!out.has(n) && n.text) take(n, byText.get(n.text)?.shift())
  const alike = (a: string, b: string) => {
    const x = new Set(a.toLowerCase().split(/\W+/).filter(Boolean))
    const y = new Set(b.toLowerCase().split(/\W+/).filter(Boolean))
    return [...x].filter((w) => y.has(w)).length * 2 >= Math.max(x.size, y.size, 1)
  }
  let from = 0
  for (let i = 0; i < now.length; ) {
    if (out.has(now[i])) {
      from = old.indexOf(out.get(now[i++])!) + 1
      continue
    }
    let end = i
    while (end < now.length && !out.has(now[end])) end++
    const until = end < now.length ? old.indexOf(out.get(now[end])!) : old.length
    const between = old.slice(from, Math.max(from, until))
    if (between.length === end - i) between.forEach((o, k) => !used.has(o) && alike(o.text, now[i + k].text) && take(now[i + k], o))
    i = end
  }
  return out
}

interface Task {
  id?: string
  text: string
  node: Block
  /** its repeating date */
  due?: Block
}
const wordsIn = (n: PackNode): string => (isBlock(n) ? (n.t === 'taskItem' ? '' : (n.c ?? []).map(wordsIn).join(n.t === 'paragraph' ? '' : '\n')) : n.x.map(([s]) => s).join(''))
function findAll(nodes: PackNode[], t: string): Block[] {
  return nodes.filter(isBlock).flatMap((n) => [...(n.t === t ? [n] : []), ...findAll(n.c ?? [], t)])
}
const tasksOf = (nodes: PackNode[]): Task[] =>
  findAll(nodes, 'taskItem').map((node) => {
    const own = (n: Block): Block[] => (n.c ?? []).filter(isBlock).flatMap((c) => (c.t === 'taskItem' ? [] : [c, ...own(c)]))
    const id = node.a?.aiId
    return { node, text: (node.c ?? []).map(wordsIn).join('\n').replace(/\s+/g, ' ').trim(), due: own(node).find((c) => repeats(c)), ...(typeof id === 'string' && id ? { id } : {}) }
  })
const setAttrs = (n: Block, a: Obj) => void (n.a = { ...n.a, ...a })

/**
 * The package's newer note with the progress in the note you have: what you ticked, when your cards are due, the
 * quizzes you took, a repeating date that moved on. What's new in it stays as the package has it.
 */
export function withProgress(next: PackNote, mine: Y.Doc): PackNote {
  const out = structuredClone(next)
  const had = (rawNote(mine).content ?? []) as PackNode[]
  for (const [n, o] of pairUp(tasksOf(had), tasksOf(out.content)).entries()) {
    const { checked, folded, aiId, start } = o.node.a ?? {}
    // (links to this to-do go by its id)
    setAttrs(n.node, { checked: checked === true || checked === 'true', ...(folded ? { folded } : {}), ...(aiId && !n.id ? { aiId } : {}) })
    if (n.due && o.due && plainText(n.due.a?.repeat) === plainText(o.due.a?.repeat)) {
      // the later one: where you got to, or where the author moved it
      const later = String(o.due.a?.date ?? '') > String(n.due.a?.date ?? '')
      if (later) setAttrs(n.due, { date: o.due.a?.date })
      if (later && start && n.node.a?.start) setAttrs(n.node, { start })
    }
  }
  const decks = findAll(had, 'flashcards')
  const cardsIn = (d: Block) => readCards(d.a?.cards).map((card) => ({ id: card.id, text: `${card.front}\n${card.back}`, card }))
  const questionsIn = (d: Block) => readQuestions(d.a?.quiz)
  const taken = new Set<Block>()
  // (a card the author moved to another deck)
  const anywhere = new Map(decks.flatMap(cardsIn).map((c) => [c.id, c.card]))
  for (const deck of findAll(out.content, 'flashcards')) {
    const ids = new Set([...readCards(deck.a?.cards), ...questionsIn(deck)].map((c) => c.id))
    const old = decks.find((d) => !taken.has(d) && d.a?.deckId === deck.a?.deckId) ?? decks.find((d) => !taken.has(d) && [...readCards(d.a?.cards), ...questionsIn(d)].some((c) => ids.has(c.id)))
    if (old) taken.add(old)
    const now = cardsIn(deck)
    const pairs = pairUp(
      old ? cardsIn(old) : [],
      now,
    )
    setAttrs(deck, {
      cards: writeCards(
        now.map((n): Flashcard => {
          const was = pairs.get(n)?.card ?? anywhere.get(n.id)
          if (!was) return n.card
          const [o] = withMemory(mine, [was])
          const [card] = resetCards([n.card])
          return { ...card, ...(o.box ? { box: o.box } : {}), ...(o.due ? { due: o.due } : {}), ...(o.mem ? { mem: o.mem } : {}) }
        }),
      ),
      ...(typeof deck.a?.quiz === 'string' && old?.a?.tries ? { tries: old.a.tries } : {}),
    })
  }
  return out
}

/** The note with words after its title, so two versions side by side can be told apart. */
export function titled(note: PackNote, more: string): PackNote {
  const out = structuredClone(note)
  const first = out.content[0]
  if (first && isBlock(first) && (first.t === 'heading' || first.t === 'paragraph') && first.c?.some((c) => !isBlock(c))) first.c.push({ x: [[more]] })
  return out
}

/**
 * Write a package's note over the one here. Only what's different is written, so what's being done in the same
 * note elsewhere is disturbed as little as can be. What's yours and not part of the package's text (marks,
 * notes and ink in books, how a book is rated) stays.
 */
export function writeOver(doc: Y.Doc, note: PackNote, files: ReadonlyMap<string, string>) {
  const src = new Y.Doc()
  Y.applyUpdate(src, unpackNote(note, files))
  const next = rawNote(src)
  const now = rawNote(doc)
  const isBook = (k: string) => k.startsWith(BOOK_INK) || k.startsWith(`frames:${BOOK_INK}`)
  doc.transact(() => {
    const a = now.content.map(plainText)
    const b = next.content.map(plainText)
    let top = 0
    while (top < a.length && top < b.length && a[top] === b[top]) top++
    let end = 0
    while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
    const root = doc.getXmlFragment(CONTENT_FIELD)
    if (a.length - top - end) root.delete(top, a.length - top - end)
    if (b.length - top - end) root.insert(top, (next.content.slice(top, b.length - end) as PackNode[]).map(asWords).map(buildBlock))

    const redrawn = new Set<string>()
    for (const k of new Set([...Object.keys(now.ink), ...Object.keys(next.ink)])) {
      if (isBook(k) || plainText(now.ink[k] ?? []) === plainText(next.ink[k] ?? [])) continue
      redrawn.add(k.split('/')[0])
      const ink = doc.getArray(`ink:${k}`)
      if (ink.length) ink.delete(0, ink.length)
      const strokes = (next.ink[k] ?? []) as unknown[]
      if (strokes.length) ink.insert(0, strokes)
    }
    for (const [field, was, will] of [
      [DRAWINGS_FIELD, now.drawings, next.drawings],
      [CANVAS_FIELD, now.canvas, next.canvas],
      [SCENE_FIELD, now.scene, next.scene],
      [FIELDS_FIELD, now.fields, next.fields],
    ] as [string, Obj, Obj][]) {
      for (const k of Object.keys(was)) if (!isBook(k) && !(k in will)) doc.getMap(field).delete(k)
      for (const [k, v] of Object.entries(will)) if (!isBook(k) && plainText(was[k]) !== plainText(v)) doc.getMap(field).set(k, v)
    }
    // (what was read in a picture or drawing may have been put right by you: only what's new or redrawn is taken)
    for (const [k, v] of Object.entries(next.transcripts as Obj)) if (!(k in now.transcripts) || redrawn.has(k.replace(/#src$/, '').split(':').at(-1)!)) doc.getMap(TRANSCRIPTS_FIELD).set(k, v)
    for (const [k, v] of Object.entries(next.books as Obj)) if (k.startsWith('f:') && !(k in now.books)) doc.getMap(BOOKS_FIELD).set(k, v)
    keepMemory(doc)
  })
  src.destroy()
}

/** A block read from a document, its words as a package has them (no empty marks). */
function asWords(n: PackNode): PackNode {
  if ('x' in n) return { x: n.x.map(([s, m]) => (m ? [s, m] : [s])) }
  return { ...n, ...(n.c ? { c: n.c.map(asWords) } : {}) }
}
