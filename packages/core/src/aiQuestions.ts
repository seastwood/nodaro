import * as Y from 'yjs'
import { getContent } from './schema'
import { plainOf } from './aiTasks'

/**
 * Questions an AI asks you, with answers to tap
 * =============================================
 *
 * They're plain text in the note, so every app, Markdown and the AI itself can read them, and an app that
 * doesn't know them shows them as they are:
 *
 *  - under a to-do, after its ❓ line: each choice is a line starting with ○, and with several questions
 *    each one is a numbered line with its choices after it;
 *  - in a plan, under the heading “Questions for you”: one list item per question, its choices in a list
 *    inside it (or a “Suggestion: …” in its text).
 *
 * Your answer is a 💬 Answer line under the question. The app draws buttons for the choices (web: aiQuestions.ts).
 */
export const CHOICE_MARK = '○'
export const ANSWER_PREFIX = '💬 Answer:'
/** The heading in a plan its questions are under, and what every plan's title starts with. */
export const PLAN_QUESTIONS = 'Questions for you'
export const PLAN_TITLE = 'Plan · '
export const isQuestionsHeading = (text: string) => /^questions for you\W*$/i.test(text.trim())
export const isAnswer = (text: string) => text.trim().startsWith('💬')

export interface Choice {
  text: string
  /** the one the AI would pick */
  suggested: boolean
}

const SUGGESTED = /\s*[([](?:suggested|recommended|my suggestion)[)\]]\s*\.?\s*$/i

/** A choice's words, without its mark and "(suggested)". */
export function readChoice(line: string): Choice {
  const t = line.trim().replace(/^○\s*/, '')
  return { text: t.replace(SUGGESTED, '').trim(), suggested: SUGGESTED.test(t) }
}

/** Does the question say what the AI does unless you say otherwise ("Suggestion: …")? */
export const hasSuggestion = (text: string) => /\b(?:suggestion|recommendation)\s*:\s*\S/i.test(text)

const isEl = (n: unknown): n is Y.XmlElement => n instanceof Y.XmlElement

/** How many questions in a plan you haven't answered yet. */
export function openPlanQuestions(doc: Y.Doc): number {
  let under = false
  let n = 0
  const blocks = getContent(doc).toArray()
  // (renamed, it's no longer a plan to the app, which draws no buttons in it)
  const first = blocks[0]
  if (!isEl(first) || !plainOf(first).startsWith(PLAN_TITLE)) return 0
  for (const b of blocks) {
    if (!isEl(b)) continue
    if (b.nodeName === 'heading') under = isQuestionsHeading(plainOf(b))
    else if (under && (b.nodeName === 'bulletList' || b.nodeName === 'orderedList'))
      for (const li of b.toArray()) {
        if (!isEl(li)) continue
        const lines = li.toArray().filter((c): c is Y.XmlElement => isEl(c) && c.nodeName === 'paragraph').map((p) => plainOf(p).trim())
        if (lines[0] && !lines.some(isAnswer)) n++
      }
  }
  return n
}

export interface AskedQuestion {
  question: string
  choices: string[]
}

/** The most questions asked at once, and choices for each (so all of it fits under the to-do). */
export const MAX_ASKED = 6
export const MAX_CHOICES = 5

/** What goes under the to-do (Markdown): the question, then its choices, or each question numbered with its own. */
export function questionLines(intro: string, choices: string[], questions: AskedQuestion[] = []): string {
  const one = (s: string) => s.replace(/\s+/g, ' ').trim()
  const list = (cs: string[]) => cs.map((c) => readChoice(one(c))).filter((c) => c.text).slice(0, MAX_CHOICES).map((c) => `${CHOICE_MARK} ${c.text}${c.suggested ? ' (suggested)' : ''}`)
  const many = questions.map((q) => ({ question: one(q.question), choices: q.choices })).filter((q) => q.question)
    // (a numbered line without choices is a question by its question mark)
    .map((q) => (q.choices.length || q.question.includes('?') ? q : { ...q, question: `${q.question.replace(/[.:]$/, '')}?` })).slice(0, MAX_ASKED)
  // the question's own numbered lines aren't questions
  const asked = many.length || choices.length ? intro.trim().replace(/^(\s*)(\d+)[.)]\s+/gm, '$1($2) ') : intro.trim()
  return [asked, ...(many.length ? many.flatMap((q, i) => [`${i + 1}. ${q.question}`, ...list(q.choices)]) : list(choices))].filter(Boolean).join('\n')
}
