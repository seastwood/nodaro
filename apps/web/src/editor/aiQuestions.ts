// The questions an AI asks you (core aiQuestions.ts), with their answers as buttons: under a to-do, and in a plan.
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { ANSWER_PREFIX, CHOICE_MARK, PLAN_TITLE, REPLY_AT, hasSuggestion, isAnswer, isQuestionsHeading, readChoice, type Choice } from '@nodaro/core'
import { api } from '../lib/api'
import { showToast } from '../lib/toast'
import { onTap } from './noteButton'

export interface Question {
  /** which one it is: asked again, or the same words elsewhere, is another question */
  key: string
  /** its number, when several are asked at once */
  n: number | null
  text: string
  choices: Choice[]
  /** after its last line, from the start of the to-do (or the list item) */
  end: number
  /** its choices' own lines: drawn as buttons instead */
  lines: { from: number; to: number }[]
}

const MARK = /^(✅|❓|💬|🚫|↩|❔|💡|👉|🔧|🧩)/
/** A line's words, its note links by their names (textContent leaves them out). */
const wordsOf = (node: PMNode) =>
  node.textBetween(0, node.content.size, ' ', (leaf) => (leaf.type.name === 'noteLink' ? (leaf.attrs.label as string) || (leaf.attrs.title as string) || 'note' : leaf.type.name === 'hardBreak' ? ' ' : '')).trim()
const NUMBERED = /^(\d{1,2})[.)]\s+(.+)$/s

/** What a to-do's last ❓ asks: one question with choices, or several numbered ones. Empty: only words to answer in the box. */
export function questionsOf(item: PMNode): Question[] {
  let start = -1
  let nth = 0
  item.forEach((c, _o, i) => {
    if (i > 0 && c.type.name === 'paragraph' && c.textContent.trim().startsWith('❓')) (start = i), nth++
  })
  if (start < 0) return []
  const all: Question[] = []
  let over = false
  item.forEach((c, offset, i) => {
    if (i < start || over) return
    const text = wordsOf(c)
    const from = 1 + offset
    const end = from + c.nodeSize
    if (i === start) return void all.push({ key: `${nth}`, n: null, text: text.replace(/^❓\s*/, ''), choices: [], end, lines: [] })
    if (c.type.name !== 'paragraph' || MARK.test(text)) return void (over = true)
    const last = all[all.length - 1]
    if (text.startsWith(CHOICE_MARK)) {
      const choice = readChoice(text)
      if (!choice.text) return
      last.choices.push(choice)
      last.lines.push({ from, to: end })
      last.end = end
      return
    }
    const m = NUMBERED.exec(text)
    if (m) all.push({ key: `${nth}.${all.length}`, n: Number(m[1]), text: m[2], choices: [], end, lines: [] })
  })
  const [head, ...numbered] = all
  if (numbered.length && numbered.every((q) => q.choices.length || q.text.includes('?'))) return numbered
  // (numbered lines that don't all ask are only what it says: the choices after them answer the ❓ itself)
  const one = { ...head, choices: all.flatMap((q) => q.choices), lines: all.flatMap((q) => q.lines), end: all[all.length - 1].end }
  return one.choices.length ? [one] : []
}

/** What's tapped and written so far, by to-do (or plan) and question: kept while the note is drawn again. */
interface Picked {
  choice: string
  text: string
}
const picks = new Map<string, Map<string, Picked>>()
const pickOf = (id: string, q: string): Picked => picks.get(id)?.get(q) ?? { choice: '', text: '' }
/** Told when an answer is tapped or written: the to-do's box can send then (aiPills.ts). */
let picked: (aiId: string) => void = () => {}
export const onPicked = (fn: (aiId: string) => void) => void (picked = fn)
/** The panels on screen (the same question can be in the note and in the dialog): each shows what was tapped in the other. */
const panels = new Map<HTMLElement, () => void>()
function setPick(id: string, q: string, p: Picked) {
  const of = picks.get(id) ?? new Map<string, Picked>()
  if (p.choice || p.text.trim()) of.set(q, p)
  else of.delete(q)
  if (of.size) picks.set(id, of)
  else picks.delete(id)
  for (const [el, show] of panels)
    if (el.isConnected) show()
    else panels.delete(el)
  picked(id)
}
export const hasPicks = (aiId: string, questions: Question[]) => questions.some((q) => picks.get(aiId)?.has(q.key))
export const clearPicks = (aiId: string) => void picks.delete(aiId)

const join = (p: Picked) => [p.choice, p.text.trim()].filter(Boolean).join(' – ')

/** Your answer in words: what you tapped and wrote at each question, then what's in the box. */
export function composeAnswer(aiId: string, questions: Question[], typed: string): string {
  const answers = questions.map((q) => join(pickOf(aiId, q.key)))
  if (!answers.some(Boolean)) return typed
  if (questions.length === 1 && questions[0].n === null) return [answers[0], typed].filter(Boolean).join(' – ')
  return [...questions.map((q, i) => `${q.n}. ${answers[i] || '(not answered)'}`), typed].filter(Boolean).join('\n')
}

/**
 * The answers to one question as buttons (tapped again: not chosen), and with `write` a line for your own words.
 * `send`: it has a Send button of its own (in a plan; a to-do's answers go with the box under it).
 */
export function answerPanel(id: string, q: Question, write: boolean, send?: () => void, changed?: () => void): HTMLElement {
  const el = document.createElement('div')
  el.className = 'ai-ask'
  el.contentEditable = 'false'
  const buttons: HTMLButtonElement[] = []
  const go = send ? document.createElement('button') : null
  const input = write ? document.createElement('input') : null
  const show = () => {
    const now = pickOf(id, q.key)
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.choice === now.choice))
    if (input && document.activeElement !== input) input.value = now.text
    if (go) go.disabled = !join(now)
    changed?.()
  }
  if (q.choices.length) {
    const group = document.createElement('div')
    group.className = 'ai-ask-choices'
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', `Answers to: ${q.text}`)
    for (const c of q.choices) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'ai-ask-choice'
      b.dataset.choice = c.text
      b.append(c.text)
      if (c.suggested) {
        const s = document.createElement('small')
        s.textContent = 'Suggested'
        b.append(' ', s)
      }
      onTap(b, () => {
        const now = pickOf(id, q.key)
        setPick(id, q.key, { ...now, choice: now.choice === c.text ? '' : c.text })
      })
      buttons.push(b)
      group.append(b)
    }
    el.append(group)
  }
  if (input) {
    const row = document.createElement('div')
    row.className = 'ai-ask-write'
    input.type = 'text'
    input.placeholder = q.choices.length ? 'Or write your own answer…' : 'Write your answer…'
    input.setAttribute('aria-label', `Your answer to: ${q.text}`)
    input.value = pickOf(id, q.key).text
    input.addEventListener('input', () => (setPick(id, q.key, { ...pickOf(id, q.key), text: input.value }), show()))
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') input.blur()
      if (e.key !== 'Enter' || e.isComposing) return
      // (never the form of the dialog it may be in)
      e.preventDefault()
      if (send && go && !go.disabled) send()
    })
    row.append(input)
    if (go && send) {
      go.type = 'button'
      go.className = 'ai-ask-send'
      go.textContent = 'Send'
      onTap(go, () => go.disabled || send())
      row.append(go)
    }
    el.append(row)
  }
  panels.set(el, show)
  show()
  return el
}

/** A plan's unanswered questions: the list items under “Questions for you”, each at its place in the note. */
export function planQuestions(doc: PMNode): { pos: number; node: PMNode; q: Question }[] {
  const out: { pos: number; node: PMNode; q: Question }[] = []
  const first = doc.firstChild
  if (first?.type.name !== 'heading' || !first.textContent.startsWith(PLAN_TITLE)) return out
  let under = false
  const seen = new Map<string, number>()
  doc.forEach((block, at) => {
    if (block.type.name === 'heading') under = isQuestionsHeading(block.textContent)
    else if (under && /^(bullet|ordered)List$/.test(block.type.name))
      block.forEach((li, off) => {
        const text = li.firstChild ? wordsOf(li.firstChild) : ''
        let answered = false
        // (the same words twice: two questions)
        const nth = seen.get(text) ?? 0
        seen.set(text, nth + 1)
        const q: Question = { key: `${text}#${nth}`, n: null, text, choices: [], end: li.nodeSize - 1, lines: [] }
        li.forEach((c, o, i) => {
          if (c.type.name === 'paragraph') answered ||= i > 0 && isAnswer(c.textContent)
          else if (!q.choices.length && /^(bullet|ordered)List$/.test(c.type.name)) {
            const lines: string[] = []
            let plain = true
            c.forEach((x) => {
              plain &&= x.childCount === 1 && x.firstChild!.isTextblock
              lines.push(x.firstChild ? wordsOf(x.firstChild) : '')
            })
            const choices = lines.map(readChoice).filter((x) => x.text)
            // (a list that only explains has no suggested one, and stays as it is)
            if (!plain || !(choices.some((x) => x.suggested) || lines.every((l) => l.startsWith(CHOICE_MARK)))) return
            q.choices.push(...choices)
            q.lines.push({ from: 1 + o, to: 1 + o + c.nodeSize })
          }
        })
        if (!text || answered) return
        if (!q.choices.length && hasSuggestion(li.textContent)) q.choices.push({ text: 'Go with the suggestion', suggested: false })
        out.push({ pos: at + 1 + off, node: li, q })
      })
  })
  return out
}

const planId = (doc: PMNode) => `plan:${doc.firstChild?.textContent ?? ''}`

/** Your answer under its question in the plan: each to-do's session reads the plan before it starts. */
function answerPlan(view: EditorView, question: string) {
  const id = planId(view.state.doc)
  const found = planQuestions(view.state.doc).find((x) => x.q.key === question)
  const answer = join(pickOf(id, question))
  if (!found || !answer || !view.editable) return
  const { schema } = view.state
  const para = schema.nodes.paragraph.create({ [REPLY_AT]: Date.now() }, schema.text(`${ANSWER_PREFIX} ${answer}`))
  setPick(id, question, { choice: '', text: '' })
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  view.dispatch(view.state.tr.insert(found.pos + found.node.nodeSize - 1, para))
  void told(found.node)
}

/** Says what happens with an answer – and when its to-do is done already, that the plan won't be read for it again. */
async function told(li: PMNode) {
  const refs: string[] = []
  li.descendants((n) => void (n.type.name === 'noteLink' && n.attrs.noteId && n.attrs.item && refs.push(`${n.attrs.noteId}:${n.attrs.item}`)))
  const now = refs.length ? await api<{ items: Record<string, { done?: boolean }> }>('POST', '/api/items/now', { refs }).catch(() => null) : null
  if (refs.length && now && refs.every((r) => now.items?.[r]?.done)) showToast('Answer saved, but that to-do is already done. To change it, open the to-do and follow up there')
  else showToast('Answer saved – AI follows it in every to-do it starts from now on')
}

const key = new PluginKey<DecorationSet>('aiQuestions')

function draw(doc: PMNode, sel: { from: number; to: number }): DecorationSet {
  const decos: Decoration[] = []
  const add = (id: string, pos: number, q: Question, write: boolean, send?: (view: EditorView) => void) => {
    for (const l of q.lines)
      // (with the cursor in them they show, to edit)
      if (!(sel.from < pos + l.to && sel.to > pos + l.from)) decos.push(Decoration.node(pos + l.from, pos + l.to, { class: 'ai-ask-line' }))
    decos.push(
      Decoration.widget(pos + q.end, (view) => answerPanel(id, q, write, send && (() => send(view))), {
        side: -2,
        ignoreSelection: true,
        stopEvent: () => true,
        key: `ai-ask:${id}:${q.key}:${q.text}:${q.choices.map((c) => `${c.text}${c.suggested ? '*' : ''}`).join('|')}`,
      }),
    )
  }
  doc.descendants((node, pos) => {
    if (node.type.name !== 'taskItem') return !node.isTextblock
    if (node.attrs.aiId && node.attrs.aiStatus === 'question')
      for (const q of questionsOf(node)) add(node.attrs.aiId as string, pos, q, q.n !== null)
    return true
  })
  for (const { pos, q } of planQuestions(doc)) add(planId(doc), pos, q, true, (view) => answerPlan(view, q.key))
  return DecorationSet.create(doc, decos)
}

export function questionsPlugin() {
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_, state) => draw(state.doc, state.selection),
      apply: (tr, old, _, state) => (tr.docChanged || (tr.selectionSet && old.find().length) ? draw(state.doc, state.selection) : old),
    },
    props: { decorations: (state) => key.getState(state) },
  })
}
