import { Editor, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskList } from '@tiptap/extension-task-list'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/sync', async () => {
  const Y = await import('yjs')
  return { sync: { open: vi.fn(), workspace: { doc: new Y.Doc(), loaded: Promise.resolve() } } }
})
vi.mock('../lib/putAway', () => ({ putAwayFinished: vi.fn(), countFinished: () => 0 }))

import { AiTaskItem } from './aiTask'
import { clearPicks, composeAnswer } from './aiQuestions'
import { askedOf } from './aiActions'

const NoteLink = Node.create({ name: 'noteLink', group: 'inline', inline: true, atom: true, addAttributes: () => ({ noteId: { default: null }, item: { default: null }, title: { default: '' }, label: { default: '' } }), renderHTML: () => ['a', {}] })

let editor: Editor | null = null
afterEach(() => {
  editor?.destroy()
  editor = null
  clearPicks('q1')
})
const p = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const li = (...content: object[]) => ({ type: 'listItem', content })
const ul = (...content: object[]) => ({ type: 'bulletList', content })
const h = (t: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text: t }] })
function make(content: object[]) {
  const element = document.createElement('div')
  document.body.append(element)
  editor = new Editor({ element, extensions: [StarterKit, TaskList, NoteLink, AiTaskItem.configure({ nested: true })], content: { type: 'doc', content } })
  return editor
}
const ask = (...lines: string[]) => make([{ type: 'taskList', content: [{ type: 'taskItem', attrs: { aiId: 'q1', aiStatus: 'question', aiBy: 'Claude' }, content: [p('Do it'), ...lines.map(p)] }] }])
const all = <T extends HTMLElement>(s: string) => [...editor!.view.dom.querySelectorAll<T>(s)]
const write = (el: HTMLInputElement, v: string) => ((el.value = v), el.dispatchEvent(new Event('input')))

describe('answers to tap', () => {
  it('one question: tap, add words, and send from the box', () => {
    const e = ask('❓ Claude: Which colour?', '○ Red (suggested)', '○ Blue')
    expect(all('.ai-ask-choice').map((b) => b.textContent)).toEqual(['Red Suggested', 'Blue'])
    const send = all<HTMLButtonElement>('.ai-chat-send')[0]
    const sent = vi.fn()
    e.view.dom.addEventListener('ai-chat', (x) => sent((x as CustomEvent).detail))
    all('.ai-ask-choice')[1].click()
    expect(send.disabled).toBe(false)
    expect(composeAnswer('q1', askedOf(e, 'q1'), 'but dark')).toBe('Blue – but dark')
    send.click()
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ aiId: 'q1', mode: 'answer', text: '' }))
    // tapped again: not chosen
    all('.ai-ask-choice')[1].click()
    expect(composeAnswer('q1', askedOf(e, 'q1'), 'Green')).toBe('Green')
  })
  it('several: each with its own, and what isn’t answered is said', () => {
    const e = ask('❓ Claude: Three things:', '1. Colour?', '○ Red', '○ Blue', '2. What name?', '3. When?')
    expect(all('.ai-ask')).toHaveLength(3)
    all('.ai-ask-choice')[0].click()
    write(all<HTMLInputElement>('.ai-ask-write input')[1], 'Nodaro')
    expect(composeAnswer('q1', askedOf(e, 'q1'), 'Thanks')).toBe('1. Red\n2. Nodaro\n3. (not answered)\nThanks')
  })
  it('choices after numbered lines that explain answer the question itself', () => {
    const e = ask('❓ Claude: Which way?', '1. Patch it', '2. Rewrite it', '○ Patch', '○ Rewrite')
    all('.ai-ask-choice')[0].click()
    expect(composeAnswer('q1', askedOf(e, 'q1'), '')).toBe('Patch')
  })
  it('what was tapped for an earlier question isn’t sent with a later one', () => {
    ask('❓ Claude: Colour?', '○ Red')
    all('.ai-ask-choice')[0].click()
    editor!.destroy()
    const e = ask('❓ Claude: Colour?', '○ Red', '💬 Answer: no', '❓ Claude: Colour?', '○ Red')
    expect(all('.ai-ask-choice')[0].getAttribute('aria-pressed')).toBe('false')
    expect(composeAnswer('q1', askedOf(e, 'q1'), '')).toBe('')
  })
  it('only the last question, and none for plain words or steps it lists', () => {
    expect(askedOf(ask('❓ Claude: Old?', '○ A', '💬 Answer: A', '❓ Claude: Why?'), 'q1')).toEqual([])
    editor!.destroy()
    expect(askedOf(ask('❓ Claude: I did this. Go on?', '1. Built it', '2. Tested it'), 'q1')).toEqual([])
  })
})

describe('questions in a plan', () => {
  const plan = [h('Plan · Thu 31 Dec 2026, 02:02', 1), h('Questions for you'), ul(li(p('Her own space?'), ul(li(p('Yes (suggested)')), li(p('No')))), li(p('Caps: how much? Suggestion: 50%.')), li(p('Done?'), p('💬 Answer: yes'))), h('Changes along the way'), ul(li(p('Nothing')))]
  it('are answered under each', () => {
    const e = make(plan)
    expect(all('.ai-ask')).toHaveLength(2)
    expect(all('.ai-ask-choice').map((b) => b.textContent)).toEqual(['Yes Suggested', 'No', 'Go with the suggestion'])
    all('.ai-ask-choice')[0].click()
    all('.ai-ask-send')[0].click()
    const first = e.state.doc.child(2).child(0)
    expect(first.lastChild!.textContent).toBe('💬 Answer: Yes')
    expect(all('.ai-ask')).toHaveLength(1)
    write(all<HTMLInputElement>('.ai-ask-write input')[0], '30%')
    all('.ai-ask-send')[0].click()
    expect(e.state.doc.child(2).child(1).lastChild!.textContent).toBe('💬 Answer: 30%')
    expect(all('.ai-ask')).toHaveLength(0)
  })
  it('the same words twice are two questions, links keep their names, and a list that explains stays', () => {
    const link = { type: 'noteLink', attrs: { noteId: 'n1', title: 'Ideas' } }
    const e = make([...plan.slice(0, 2), ul(li(p('Now?'), ul(li(p('Yes (suggested)')))), li(p('Now?'), ul(li(p('Yes (suggested)')), li({ type: 'paragraph', content: [{ type: 'text', text: 'In ' }, link] }))), li(p('Why?'), ul(li(p('Some background')))))])
    expect(all('.ai-ask-choice').map((b) => b.textContent)).toEqual(['Yes Suggested', 'Yes Suggested', 'In Ideas'])
    expect(all('.ai-ask-line')).toHaveLength(2)
    all('.ai-ask-choice')[2].click()
    expect(all<HTMLButtonElement>('.ai-ask-send').map((b) => b.disabled)).toEqual([true, false, true])
    all('.ai-ask-send')[1].click()
    expect(e.state.doc.child(2).child(0).childCount).toBe(2)
    expect(e.state.doc.child(2).child(1).lastChild!.textContent).toBe('💬 Answer: In Ideas')
  })
  it('only in a plan', () => {
    make([h('My note', 1), ...plan.slice(1)])
    expect(all('.ai-ask')).toHaveLength(0)
  })
})
