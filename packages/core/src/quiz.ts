import * as Y from 'yjs'
import { cardSource, shuffled, type CardSource, type Flashcard } from './flashcards'
import { newId } from './ids'
import { getContent } from './schema'

/**
 * Quizzes in a note (web: editor/quiz.tsx; server: ai.ts makeQuiz, markAnswers)
 * =============================================================================
 *
 * A quiz is kept in a flash card block that has a `quiz` attribute (its questions, JSON) and a `tries`
 * attribute (the times it was taken, JSON), with no cards. It isn't a block of its own on purpose: an app
 * from before quizzes deletes blocks it doesn't know, for every device, as soon as it opens the note. This
 * way it shows an empty deck there, and the quiz stays. Two attributes, so that questions changed on one
 * device and answers given on another don't overwrite each other.
 *
 * A question has choices, one or more of them right, or is answered in your own words. Choices are marked
 * here; words that aren't the answer to the letter are marked by your AI, or by you.
 */
export interface QuizQuestion {
  id: string
  q: string
  /** absent: answered in your own words */
  choices?: string[]
  /** which choices are right (their places) */
  right?: number[]
  /** the answer in words (several that count: " / " between them) */
  answer?: string
  /** why, shown once it's marked */
  why?: string
  /** the AI model that made it */
  by?: string
  src?: CardSource
}

/** 1 right, 0.5 partly, 0 wrong */
export type Mark = 0 | 0.5 | 1
export interface QuizAnswer {
  /** what was answered: the choices' texts, or the words written */
  said: string[]
  /** absent: not marked yet */
  mark?: Mark
  /** the AI that marked it, or 'you'; absent: marked by the answer itself */
  by?: string
  note?: string
}
export interface QuizTry {
  id: string
  at: number
  answers: Record<string, QuizAnswer>
}

export const MAX_QUESTIONS = 200
const MAX_TRIES = 10
const MAX_CHOICES = 8
const MAX_TEXT = 2000

const str = (v: unknown, max = MAX_TEXT) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '')
const list = (json: unknown): Record<string, unknown>[] => {
  let raw = json
  try {
    if (typeof json === 'string') raw = JSON.parse(json || '[]')
  } catch {
    return []
  }
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object') : []
}

/** A quiz's questions from its attribute, or anything sent (what's broken is left out). */
export function readQuestions(json: unknown): QuizQuestion[] {
  const out: QuizQuestion[] = []
  const ids = new Set<string>()
  for (const o of list(json)) {
    const q = str(o.q)
    const choices = Array.isArray(o.choices) ? o.choices.slice(0, MAX_CHOICES).map((c) => str(c)) : null
    const answer = str(o.answer)
    if (!q && !answer && !choices?.some(Boolean)) continue
    let id = str(o.id, 64)
    if (!id || ids.has(id)) id = newId()
    ids.add(id)
    const one: QuizQuestion = { id, q }
    if (choices) {
      one.choices = choices
      one.right = Array.isArray(o.right) ? [...new Set(o.right.filter((n): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < choices.length))].sort((a, b) => a - b) : []
    } else one.answer = answer
    const why = str(o.why)
    if (why) one.why = why
    const by = str(o.by, 120)
    if (by) one.by = by
    const src = cardSource(o.src)
    if (src) one.src = src
    out.push(one)
  }
  return out.slice(0, MAX_QUESTIONS)
}
export const writeQuestions = (questions: QuizQuestion[]) => JSON.stringify(questions.slice(0, MAX_QUESTIONS))

const isMark = (v: unknown): v is Mark => v === 0 || v === 0.5 || v === 1

/** The times a quiz was taken, the latest last. */
export function readTries(json: unknown): QuizTry[] {
  return list(json)
    .map((o): QuizTry => {
      const answers: [string, QuizAnswer][] = []
      for (const [id, v] of Object.entries((o.answers ?? {}) as Record<string, Record<string, unknown> | null>)) {
        if (!v || typeof v !== 'object') continue
        const a: QuizAnswer = { said: Array.isArray(v.said) ? v.said.slice(0, MAX_CHOICES).map((s) => str(s)) : [] }
        if (isMark(v.mark)) a.mark = v.mark
        if (str(v.by)) a.by = str(v.by, 120)
        if (str(v.note)) a.note = str(v.note, 500)
        answers.push([id, a])
      }
      return { id: str(o.id, 64) || newId(), at: Number(o.at) || 0, answers: Object.fromEntries(answers) }
    })
    .filter((t) => Object.keys(t.answers).length)
    .slice(-MAX_TRIES)
}
export const writeTries = (tries: QuizTry[]) => JSON.stringify(tries.slice(-MAX_TRIES))

/** It can be asked: a question, with a right choice among others or an answer. */
export const isReady = (q: QuizQuestion) =>
  Boolean(q.q) && (q.choices ? q.choices.filter(Boolean).length > 1 && Boolean(q.right?.some((i) => q.choices![i])) : Boolean(q.answer))

/** The choices that are filled in, and whether each is right. */
export const shownChoices = (q: QuizQuestion) => (q.choices ?? []).map((text, i) => ({ text, right: Boolean(q.right?.includes(i)) })).filter((c) => c.text)

/** What's right, in words. */
export const rightAnswers = (q: QuizQuestion): string[] => (q.choices ? (q.right ?? []).map((i) => q.choices![i]).filter(Boolean) : q.answer ? [q.answer] : [])

/** Case, spacing, quotes around it and a full stop don't count. A minus sign does. */
const plain = (s: string) =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"']+|[\s"'.]+$/g, '')

/** The mark for an answer, or null when it takes a reader to say (words other than the answer's). */
export function markOf(q: QuizQuestion, said: string[]): Mark | null {
  if (q.choices) {
    // (to the letter: “Mb” and “MB” can be two choices)
    const given = new Set(said.map((s) => s.trim()).filter(Boolean))
    const right = new Set(rightAnswers(q).map((s) => s.trim()))
    if (!given.size || [...given].some((s) => !right.has(s))) return 0
    return given.size === right.size ? 1 : 0.5
  }
  const given = said.map(plain).filter(Boolean)
  if (!given.length) return 0
  return [q.answer ?? '', ...(q.answer ?? '').split(/\s\/\s/)].some((a) => plain(a) && plain(a) === given[0]) ? 1 : null
}

/** A try from the answers given; what can't be marked here is left without a mark. */
export function newTry(questions: QuizQuestion[], said: Record<string, string[]>, now = Date.now()): QuizTry {
  const answers: Record<string, QuizAnswer> = {}
  for (const q of questions) {
    const a: QuizAnswer = { said: (said[q.id] ?? []).map((s) => s.trim().slice(0, MAX_TEXT)).filter(Boolean) }
    const mark = markOf(q, a.said)
    if (mark !== null) a.mark = mark
    answers[q.id] = a
  }
  return { id: newId(), at: now, answers }
}

/** A try without answers that can't be marked any more, as their question was deleted. */
export const markable = (t: QuizTry, questions: QuizQuestion[]): QuizTry => ({
  ...t,
  answers: Object.fromEntries(Object.entries(t.answers).filter(([id, a]) => a.mark !== undefined || questions.some((q) => q.id === id))),
})

/** How a try went. `percent` is of the marked answers; `waiting`: how many have no mark yet. */
export function scoreOf(t: QuizTry): { points: number; of: number; waiting: number; percent: number } {
  const all = Object.values(t.answers)
  const marked = all.filter((a) => a.mark !== undefined)
  const points = marked.reduce((n, a) => n + a.mark!, 0)
  return { points, of: all.length, waiting: all.length - marked.length, percent: marked.length ? Math.round((points / marked.length) * 100) : 0 }
}

/** The questions with more added, ones asked already left out. */
export function mergeQuestions(have: QuizQuestion[], more: QuizQuestion[]): { questions: QuizQuestion[]; added: number; skipped: number } {
  const asked = new Set(have.map((q) => plain(q.q)))
  const ids = new Set(have.map((q) => q.id))
  const questions = [...have]
  let skipped = 0
  for (const q of more) {
    if (asked.has(plain(q.q))) skipped++
    else if (questions.length < MAX_QUESTIONS) {
      asked.add(plain(q.q))
      const id = ids.has(q.id) ? newId() : q.id
      ids.add(id)
      questions.push({ ...q, id })
    }
  }
  return { questions, added: questions.length - have.length, skipped }
}

/** A question whose choices are in a new order (whoever writes one tends to put the right answer first). */
function mixed(q: QuizQuestion): QuizQuestion {
  if (!q.choices) return q
  const order = shuffled(q.choices.map((_, i) => i))
  return { ...q, choices: order.map((i) => q.choices![i]), right: (q.right ?? []).map((i) => order.indexOf(i)).sort((a, b) => a - b) }
}

/**
 * A quiz from flash cards, without an AI: the front is the question, the wrong choices are other cards'
 * backs. With too few of those, or a long back, it's answered in words. Cards that need their pictures are left out.
 */
export function quizFromCards(cards: Flashcard[], count = 20): QuizQuestion[] {
  const usable = cards.filter((c) => c.front.trim() && c.back.trim() && !c.frontImgs?.length)
  return shuffled(usable)
    .slice(0, count)
    .map((c) => {
      const q: QuizQuestion = { id: newId(), q: c.front.trim(), ...(c.src ? { src: c.src } : {}) }
      // (every answer to the same question is right, so none of them is a wrong choice)
      const seen = new Set(usable.filter((o) => plain(o.front) === plain(c.front)).map((o) => plain(o.back)))
      const wrong: string[] = []
      for (const o of c.back.length > 160 ? [] : shuffled(usable)) {
        if (wrong.length === 3) break
        if (o.back.length > 160 || seen.has(plain(o.back))) continue
        seen.add(plain(o.back))
        wrong.push(o.back.trim())
      }
      return wrong.length < 2 ? { ...q, answer: c.back.trim() } : mixed({ ...q, choices: [c.back.trim(), ...wrong], right: [0] })
    })
}

/** The JSON in an AI's answer: a list, or an object with one in it. */
function listFromAi(text: string): Record<string, unknown>[] {
  const s = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  const at = s.search(/[[{]/)
  for (const t of [/```(?:json)?\s*([\s\S]*?)```/.exec(s)?.[1], at < 0 ? undefined : s.slice(at, Math.max(s.lastIndexOf(']'), s.lastIndexOf('}')) + 1)]) {
    if (!t) continue
    try {
      const v = JSON.parse(t.trim()) as unknown
      const arr = Array.isArray(v) ? v : Object.values(v as object).find(Array.isArray)
      if (arr) return list(arr)
    } catch {
      /* not that */
    }
  }
  return []
}

const LABEL = /^\s*\(?([A-Ha-h1-8])[).:]\s+/

/** Questions from an AI's answer. One whose right choice can't be told is left out. */
export function questionsFromAi(text: string): QuizQuestion[] {
  const out: QuizQuestion[] = []
  for (const o of listFromAi(text)) {
    const q = str(o.question ?? o.q)
    const said = (Array.isArray(o.answer) ? o.answer : [o.answer ?? o.correct]).map((a) => str(a)).filter(Boolean)
    if (!q || !said.length) continue
    const why = str(o.why ?? o.explanation)
    const one: QuizQuestion = { id: newId(), q, ...(why ? { why } : {}) }
    let choices = Array.isArray(o.choices ?? o.options) ? ((o.choices ?? o.options) as unknown[]).map((c) => str(c)).filter(Boolean) : []
    if (!choices.length) {
      out.push({ ...one, answer: said.join(', ') })
      continue
    }
    const labelled = choices.every((c) => LABEL.test(c))
    const bare = (s: string) => (labelled ? s.replace(LABEL, '') : s)
    choices = [...new Set(choices.map(bare))].slice(0, MAX_CHOICES)
    const right = said.map((a) => {
      const exact = choices.findIndex((c) => c === a || c === bare(a))
      // (written a little differently: only when that can be just one of them)
      const like = choices.filter((c) => plain(c) === plain(a) || plain(c) === plain(bare(a)))
      const i = exact >= 0 ? exact : like.length === 1 ? choices.indexOf(like[0]) : -1
      // ("B", for the second one)
      return i >= 0 || !/^[A-Ha-h][).]?$/.test(a) ? i : a.toUpperCase().charCodeAt(0) - 65
    })
    if (right.some((i) => i < 0 || i >= choices.length) || choices.length < 2) continue
    // (true and false stay in that order)
    const two = choices.length === 2 && choices.every((c) => /^(true|false|yes|no)$/i.test(c))
    const made = { ...one, choices, right: [...new Set(right)] }
    out.push(two ? made : mixed(made))
  }
  return out.slice(0, MAX_QUESTIONS)
}

/** An AI's marks for answers numbered from 1; one it left out, or marked unclearly, isn't there. */
export function marksFromAi(text: string): Map<number, { mark: Mark; note?: string }> {
  const out = new Map<number, { mark: Mark; note?: string }>()
  for (const o of listFromAi(text)) {
    const mark = ({ right: 1, correct: 1, partly: 0.5, partial: 0.5, wrong: 0, incorrect: 0 } as Record<string, Mark>)[str(o.mark).toLowerCase()]
    const n = Number(o.n)
    if (mark === undefined || !Number.isInteger(n)) continue
    const note = str(o.note, 500)
    out.set(n, { mark, ...(note ? { note } : {}) })
  }
  return out
}

// --- in a note ---------------------------------------------------------------------------------------

/** A flash card block that holds a quiz. */
export const isQuizBlock = (el: Y.XmlElement) => el.nodeName === 'flashcards' && typeof el.getAttribute('quiz') === 'string'

function quizBlocks(doc: Y.Doc): Y.XmlElement[] {
  const out: Y.XmlElement[] = []
  const walk = (node: Y.XmlFragment | Y.XmlElement) => {
    for (const c of node.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (isQuizBlock(c)) out.push(c)
      else walk(c)
    }
  }
  walk(getContent(doc))
  return out
}
const blockOf = (doc: Y.Doc, deckId: string) => quizBlocks(doc).find((el) => String(el.getAttribute('deckId') ?? '') === deckId)

export const noteQuizzes = (doc: Y.Doc): { deckId: string; title: string; questions: QuizQuestion[]; tries: QuizTry[] }[] =>
  quizBlocks(doc).map((el) => ({ deckId: String(el.getAttribute('deckId') ?? ''), title: String(el.getAttribute('title') ?? ''), questions: readQuestions(el.getAttribute('quiz')), tries: readTries(el.getAttribute('tries')) }))

/** Change the times a quiz in a note was taken. False when it isn't there any more. */
export function changeTries(doc: Y.Doc, deckId: string, change: (tries: QuizTry[]) => QuizTry[]): boolean {
  const el = blockOf(doc, deckId)
  if (!el) return false
  doc.transact(() => el.setAttribute('tries', writeTries(change(readTries(el.getAttribute('tries'))))))
  return true
}

/** Add questions to a quiz in this note, or to a new one at its end (`deckId` null). Null when that quiz isn't there any more. */
export function addQuestions(doc: Y.Doc, deckId: string | null, title: string, more: QuizQuestion[]): { deckId: string; added: number; skipped: number } | null {
  const el = deckId === null ? null : blockOf(doc, deckId)
  if (el === undefined) return null
  const { questions, added, skipped } = mergeQuestions(el ? readQuestions(el.getAttribute('quiz')) : [], more)
  if (!added) return { deckId: deckId ?? '', added, skipped }
  const id = deckId ?? newId()
  doc.transact(() => {
    if (el) {
      el.setAttribute('quiz', writeQuestions(questions))
      if (title && !String(el.getAttribute('title') ?? '').trim()) el.setAttribute('title', title.slice(0, 80))
      return
    }
    const quiz = new Y.XmlElement('flashcards')
    for (const [k, v] of Object.entries({ deckId: id, title: title.slice(0, 80), cards: '[]', quiz: writeQuestions(questions) })) quiz.setAttribute(k, v)
    const root = getContent(doc)
    const last = root.length ? root.get(root.length - 1) : null
    // before an empty last line, which stays there to write on
    const blank = last instanceof Y.XmlElement && last.nodeName === 'paragraph' && !last.toArray().some((c) => !(c instanceof Y.XmlText) || c.length)
    if (blank) root.insert(root.length - 1, [quiz])
    else root.insert(root.length, [quiz, new Y.XmlElement('paragraph')])
  })
  return { deckId: id, added, skipped }
}

/** The tries with marks put on one of them; an answer marked meanwhile (by you) keeps its mark. */
export const withMarks = (tries: QuizTry[], tryId: string, marks: Record<string, { mark: Mark; note?: string }>, by: string): QuizTry[] =>
  tries.map((t) =>
    t.id !== tryId ? t : { ...t, answers: Object.fromEntries(Object.entries(t.answers).map(([id, a]) => [id, marks[id] && a.mark === undefined ? { ...a, ...marks[id], by } : a])) },
  )

/** Put marks on a try in a note. False when the quiz or that try isn't there (yet, or any more). */
export function saveMarks(doc: Y.Doc, deckId: string, tryId: string, marks: Record<string, { mark: Mark; note?: string }>, by: string): boolean {
  const el = blockOf(doc, deckId)
  const tries = el ? readTries(el.getAttribute('tries')) : []
  if (!el || !tries.some((t) => t.id === tryId)) return false
  doc.transact(() => el.setAttribute('tries', writeTries(withMarks(tries, tryId, marks, by))))
  return true
}

const htmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A quiz to print, share or show on a slide: its finished questions without their answers, or with them (`key`). */
export function quizHtml(title: string, questions: QuizQuestion[], opts: { key?: boolean; lines?: boolean } = {}): string {
  const item = (q: QuizQuestion) => {
    const why = opts.key && q.why ? `<p><em>${htmlText(q.why)}</em></p>` : ''
    if (!q.choices) return `<p>${htmlText(q.q)}</p>${opts.key ? `<p><strong>${htmlText(q.answer ?? '')}</strong></p>` : opts.lines ? '<p><br><br><br></p>' : ''}${why}`
    const choices = shownChoices(q).map((c) => `<li>${opts.key && c.right ? `<strong>${htmlText(c.text)} ✓</strong>` : htmlText(c.text)}</li>`)
    return `<p>${htmlText(q.q)}</p><ol type="A">${choices.join('')}</ol>${why}`
  }
  return `<div class="quiz"><p><strong>${htmlText(title || 'Quiz')}</strong></p><ol>${questions.filter(isReady).map((q) => `<li>${item(q)}</li>`).join('')}</ol></div>`
}
