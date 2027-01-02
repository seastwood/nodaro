import { Editor, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { KindedTaskList as TaskList } from './checklistKind'
import { ItemAddRow } from './itemAddRow'
import { afterEach, describe, expect, it, vi } from 'vitest'

// the app's stores aren't needed to draw a note's AI to-dos
vi.mock('../lib/sync', async () => {
  const Y = await import('yjs')
  return { sync: { open: vi.fn(), workspace: { doc: new Y.Doc(), loaded: Promise.resolve() } } }
})
vi.mock('../lib/putAway', () => ({ putAwayFinished: vi.fn(), countFinished: () => 0 }))

import { createNote } from '@nodaro/core'
import { AiTaskItem } from './aiTask'
import { goToItem } from './AiPillMenu'
import { cleared, followUp, markedDone, patchItem } from './aiActions'
import { addressesIn } from './aiReplies'
import { ReplyTime, fullWhen, whenLabel } from './replyTime'
import { SectionFold } from './sectionFold'
import { DueDate } from './dueDate'
import { workspaceDoc } from '../lib/workspace'

/** A stand-in for the note-link chip (noteLink.tsx needs the workspace). */
const NoteLink = Node.create({
  name: 'noteLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ id: { default: null }, noteId: { default: null }, title: { default: '' } }),
  parseHTML: () => [{ tag: 'a[data-note-link]' }],
  renderHTML: ({ HTMLAttributes }) => ['a', { 'data-note-link': HTMLAttributes.id }, HTMLAttributes.title],
})

let editor: Editor | null = null
afterEach(() => {
  editor?.destroy()
  editor = null
})

const text = (t: string) => ({ type: 'text', text: t })
const p = (t: string, extra: object[] = []) => ({ type: 'paragraph', content: [text(t), ...extra] })
const aiItem = (title: string, attrs: Record<string, unknown>, lines: string[] = []) => ({
  type: 'taskItem',
  attrs: { checked: attrs.aiStatus === 'done', ...attrs },
  content: [p(title), ...lines.map((l) => p(l))],
})

function make(content: object[], editable = true, noteId: string | null = null) {
  const element = document.createElement('div')
  document.body.append(element)
  editor = new Editor({
    element,
    editable,
    extensions: [StarterKit.configure({ undoRedo: false }), TaskList, ItemAddRow, AiTaskItem.configure({ nested: true }), SectionFold, NoteLink, ReplyTime.configure({ noteId })],
    content: { type: 'doc', content },
  })
  return editor
}
const dom = () => editor!.view.dom as HTMLElement
const replies = () => [...dom().querySelectorAll<HTMLElement>('[data-ai-reply]')]
const isOpen = (el: HTMLElement) => el.classList.contains('open')
/** The doc position just inside the paragraph that starts with `start`. */
function posIn(start: string): number {
  let at = -1
  editor!.state.doc.descendants((n, pos) => {
    if (at < 0 && n.type.name === 'paragraph' && n.textContent.startsWith(start)) at = pos + 1
    return at < 0
  })
  expect(at).toBeGreaterThan(0)
  return at
}

const DONE = { aiId: 'ai1', aiStatus: 'done', aiBy: 'Claude Code' }

describe('compact AI replies', () => {
  it('marks the reply lines under an AI to-do: the AI’s on one side, yours on the other', () => {
    make([
      {
        type: 'taskList',
        content: [aiItem('Fix the thing', DONE, ['✅ Fixed it, and a lot more to say about it', '💬 thanks', '↩ earlier', 'a plain line'])],
      },
    ])
    const r = replies()
    expect(r.map((e) => e.textContent)).toEqual(['✅ Fixed it, and a lot more to say about it', '💬 thanks', '↩ earlier'])
    expect(r.map((e) => e.className)).toEqual(['ai-reply theirs', 'ai-reply mine', 'ai-reply context'])
    expect(r.map((e) => e.dataset.aiReply)).toEqual(['ai1:1', 'ai1:2', 'ai1:3'])
  })

  it('leaves alone the item’s own line, plain to-dos, and lines that only look like replies', () => {
    make([
      {
        type: 'taskList',
        content: [
          aiItem('✅ starts like a reply', DONE),
          { type: 'taskItem', attrs: { checked: false }, content: [p('mine'), p('✅ not an AI to-do')] },
        ],
      },
      p('✅ not in a to-do'),
    ])
    expect(replies()).toEqual([])
  })

  it('opens the reply the cursor is in, and closes it when the cursor leaves', () => {
    make([{ type: 'taskList', content: [aiItem('Ask', { ...DONE, aiStatus: 'ready' }, ['❓ Which one?', '💬 The red one'])] }])
    expect(replies().map(isOpen)).toEqual([false, false])
    editor!.commands.setTextSelection(posIn('❓') + 2)
    expect(replies().map(isOpen)).toEqual([true, false])
    editor!.commands.setTextSelection(posIn('💬') + 1)
    expect(replies().map(isOpen)).toEqual([false, true])
    editor!.commands.setTextSelection(posIn('Ask'))
    expect(replies().map(isOpen)).toEqual([false, false])
  })

  it('the question it waits on is open in full, older ones aren’t', () => {
    make([{ type: 'taskList', content: [aiItem('Ask', { ...DONE, aiStatus: 'question' }, ['❓ Old?', '💬 Answer: yes', '❓ New?'])] }])
    expect(replies().map(isOpen)).toEqual([false, false, true])
  })
  it('a tap on a closed reply (keyboard down) opens it without moving the cursor', () => {
    make([{ type: 'taskList', content: [aiItem('Fix', DONE, ['✅ Done, long text'])] }])
    const before = editor!.state.selection.from
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    replies()[0].dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(isOpen(replies()[0])).toBe(true)
    expect(editor!.state.selection.from).toBe(before)
    // an open one is left to the editor (the cursor goes there)
    const again = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    replies()[0].dispatchEvent(again)
    expect(again.defaultPrevented).toBe(false)
  })

  it('a new reply line is picked up as it’s written', () => {
    make([{ type: 'taskList', content: [aiItem('Fix', { aiId: 'ai1', aiStatus: 'working', aiBy: 'Claude Code' })] }])
    expect(replies()).toEqual([])
    const end = posIn('Fix') + 'Fix'.length + 1 // after the first paragraph
    // as the AI's line arrives from sync: the cursor stays where it was, so it comes in closed
    const { state, view } = editor!
    view.dispatch(state.tr.insert(end, state.schema.nodeFromJSON(p('🚫 Can’t do this'))))
    expect(replies().map((e) => e.className)).toEqual(['ai-reply theirs'])
  })
})

describe('the put-away line', () => {
  const line = () => p('📦 Put away: ', [{ type: 'noteLink', attrs: { id: 'd1', title: 'Thu 10 Dec' } }])

  it('is marked, with an × that removes it', () => {
    make([p('Prompts'), line(), p('after')])
    const el = dom().querySelector<HTMLElement>('.ai-put-away')
    expect(el?.textContent).toContain('📦 Put away:')
    const x = dom().querySelector<HTMLButtonElement>('.ai-put-away-remove')!
    expect(x.getAttribute('aria-label')).toBe('Remove this line')
    x.click()
    expect(editor!.getText()).not.toContain('Put away')
    expect(editor!.getText()).toContain('Prompts')
    expect(editor!.getText()).toContain('after')
  })

  it('in a read-only note the × does nothing', () => {
    make([line()], false)
    dom().querySelector<HTMLButtonElement>('.ai-put-away-remove')!.click()
    expect(editor!.getText()).toContain('Put away')
  })

  it('only a 📦 line with links counts', () => {
    make([p('📦 Put away: nothing linked'), p('Put away ', [{ type: 'noteLink', attrs: { id: 'd1', title: 'x' } }])])
    expect(dom().querySelector('.ai-put-away')).toBeNull()
    expect(dom().querySelector('.ai-put-away-remove')).toBeNull()
  })
})

describe('a finished to-do that leaves you something to do', () => {
  it('its pill says For you until it’s handled, and its 👉 line is shown in full', async () => {
    const { label } = await import('./aiShared')
    const { replies } = await import('./aiReplies')
    expect(label({ aiStatus: 'done', aiBy: 'Claude', aiNeeds: 'Run the update' })).toMatchObject({ text: 'For you · Claude', cls: 'needs' })
    expect(label({ aiStatus: 'done', aiBy: 'Claude' })).toMatchObject({ text: 'Done · Claude', cls: 'done' })
    const editor = new Editor({ extensions: [StarterKit, TaskList, (await import('./aiTask')).AiTaskItem] })
    const item = (needs: string | null) => ({
      type: 'taskList',
      content: [{ type: 'taskItem', attrs: { checked: true, aiId: 'needs00001', aiStatus: 'done', aiNeeds: needs }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Add it' }] }, { type: 'paragraph', content: [{ type: 'text', text: '✅ Claude: Added it.' }] }, { type: 'paragraph', content: [{ type: 'text', text: '👉 For you: Run the update' }] }] }],
    })
    const classes = (needs: string | null) => {
      editor.commands.setContent({ type: 'doc', content: [item(needs)] })
      // the line decorations' classes, and "reply" for the Reply button on the 👉 line
      return replies(editor.state.doc, { from: 0, to: 0 }, new Set())
        .find()
        .map((d) => (d as unknown as { type: { attrs?: { class: string } } }).type.attrs?.class ?? 'reply')
    }
    expect(classes('Run the update')).toEqual(['ai-reply theirs', 'ai-reply theirs needs open', 'reply'])
    expect(classes(null)).toEqual(['ai-reply theirs', 'ai-reply theirs needs handled open'])
    editor.destroy()
  })
})

describe('marking an AI to-do done yourself', () => {
  const ASKS = { aiId: 'aim', aiStatus: 'question', aiBy: 'Claude', checked: false }

  it('ticks it and says you did, whatever it was waiting on', () => {
    make([{ type: 'taskList', content: [aiItem('Choose', ASKS, ['❓ Which one?'])] }])
    patchItem(editor!, 'aim', markedDone(editor!, 'aim'))
    expect(editor!.state.doc.firstChild!.firstChild!.attrs).toMatchObject({ checked: true, aiStatus: 'done', aiBy: 'you', aiId: 'aim', aiNeeds: null })
    expect(editor!.state.doc.textContent).toContain('Which one?')
  })

  it('a repeating one is no longer AI’s, to move on to its next date', () => {
    const due = { type: 'dueDate', attrs: { date: '2027-01-02', repeat: 'weekly' } }
    const item = { type: 'taskItem', attrs: ASKS, content: [p('Water ', [due])] }
    const element = document.createElement('div')
    editor = new Editor({ element, extensions: [StarterKit.configure({ undoRedo: false }), TaskList, AiTaskItem.configure({ nested: true }), DueDate], content: { type: 'doc', content: [{ type: 'taskList', content: [item] }] } })
    patchItem(editor, 'aim', markedDone(editor, 'aim'))
    const node = editor.state.doc.firstChild!.firstChild!
    expect(node.attrs).toMatchObject({ checked: false, aiStatus: null, aiBy: null, aiId: 'aim' })
    expect(node.firstChild!.lastChild!.attrs.date).not.toBe('2027-01-02')
  })
})

describe('the box under an AI to-do: pictures', () => {
  const QUESTION = { aiId: 'aiq', aiStatus: 'question', aiBy: 'Claude Code' }
  const box = () => dom().querySelector<HTMLElement>('.ai-chat')!
  const input = () => box().querySelector('textarea')!
  const paste = (files: File[], text = '') => {
    const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }
    e.clipboardData = { items: files.map((f) => ({ kind: 'file', getAsFile: () => f })), getData: () => text }
    input().dispatchEvent(e)
  }
  const png = () => new File(['x'], 'shot.png', { type: 'image/png' })
  URL.createObjectURL ??= () => 'blob:x'
  URL.revokeObjectURL ??= () => undefined

  it('a pasted picture waits in the box beside what’s typed (no dialog), and goes with it', async () => {
    make([{ type: 'taskList', content: [aiItem('Ask', QUESTION, ['❓ Which one?'])] }])
    const sent: unknown[] = []
    dom().addEventListener('ai-chat', (e) => sent.push((e as CustomEvent).detail))
    input().value = 'The red one'
    input().dispatchEvent(new Event('input'))
    paste([png()])
    expect(sent).toEqual([])
    expect(input().value).toBe('The red one')
    expect(box().querySelectorAll('.ai-chat-pics img')).toHaveLength(1)
    box().querySelector<HTMLButtonElement>('.ai-chat-send')!.click()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ aiId: 'aiq', mode: 'answer', text: 'The red one' })
    expect((sent[0] as { files: File[] }).files).toHaveLength(1)
    expect((sent[0] as { dialog?: boolean }).dialog).toBeUndefined()
    expect(box().querySelectorAll('.ai-chat-pics img')).toHaveLength(0)
  })

  it('what a closed dialog kept shows in the box again', async () => {
    const { keepDraft, draftOf } = await import('./aiPills')
    make([{ type: 'taskList', content: [aiItem('Ask', { ...QUESTION, aiId: 'aiq2' }, ['❓ Which one?'])] }])
    keepDraft('aiq2', 'Half an answer', [png()])
    expect(input().value).toBe('Half an answer')
    expect(box().querySelectorAll('.ai-chat-pics img')).toHaveLength(1)
    expect(draftOf('aiq2').files).toHaveLength(1)
    keepDraft('aiq2', '', [])
    expect(input().value).toBe('')
  })
})

describe('the AI’s question, with its links', () => {
  it('keeps note links as links (they used to vanish from the dialog)', async () => {
    const { questionOf } = await import('./aiActions')
    make([
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false, aiId: 'aiq3', aiStatus: 'question' },
            content: [p('Ask'), p('❓ Which? See ', [{ type: 'noteLink', attrs: { noteId: 'n1', title: 'Fonts' } }, text(' first.')])],
          },
        ],
      },
    ])
    const q = questionOf(editor!, 'aiq3')
    expect(q[0]).toBe('Which? See ')
    expect(q[1]).toMatchObject({ noteId: 'n1', title: 'Fonts' })
    expect(q[2]).toBe(' first.')
  })
})

describe('the header of an AI card', () => {
  const head = (n = 0) => dom().querySelectorAll<HTMLElement>('.ai-head')[n]
  const READY = { aiId: 'aih1', aiStatus: 'ready', aiPri: 'high' }

  it('comes before the item’s text, with its status in a word and its priority', () => {
    make([{ type: 'taskList', content: [aiItem('Fix it', READY), aiItem('Old', DONE)] }])
    expect(head().nextElementSibling?.textContent).toBe('Fix it')
    expect(head().querySelector('.ai-status')?.textContent).toBe('Ready')
    expect(head().querySelector('.pri-mark.high')).not.toBeNull()
    // finished: no priority any more
    expect(head(1).querySelector('.ai-status')?.textContent).toBe('Done')
    expect(head(1).querySelector('.pri-mark')).toBeNull()
    expect(head(1).querySelector('.ai-stats')?.textContent).toBe('Stats')
  })

  it('shows its number in the queue when it’s known, without drawing the header again', async () => {
    const { aiQueueStore } = await import('../lib/aiQueue')
    make([{ type: 'taskList', content: [aiItem('Fix it', READY)] }])
    const before = head()
    const place = before.querySelector<HTMLElement>('.ai-place')!
    expect(place.hidden).toBe(true)
    const t = (aiId: string) => ({ noteId: 'n1', title: '', folder: [], aiId, text: aiId, state: 'queued' as const, by: null, key: null, at: null, note: null, priority: null, yourAi: false, ask: false, after: [] })
    const projects = [{ id: 'p', name: 'P', notes: ['n1'], next: ['n1:first', 'n1:aih1'], runs: [], commitMode: null }]
    aiQueueStore.set({ q: { items: [t('aih1'), t('first')], automations: { onReady: [], running: [] }, projects } })
    expect(place.textContent).toBe('#2')
    expect(head()).toBe(before)
    aiQueueStore.set({ q: null })
    expect(place.hidden).toBe(true)
  })

  it('says when it’s you a waiting one comes down to, also further down the line and in another note', async () => {
    const { aiQueueStore } = await import('../lib/aiQueue')
    make([
      {
        type: 'taskList',
        content: [
          aiItem('Choose', { aiId: 'haskyou1', aiStatus: 'question' }),
          aiItem('Build', { aiId: 'hbuild1', aiStatus: 'ready', aiAfter: 'haskyou1' }),
          aiItem('Ship', { aiId: 'hship1', aiStatus: 'ready', aiAfter: 'hbuild1' }),
          aiItem('Film', { aiId: 'hfilm1', aiStatus: 'ready', aiAfter: 'notefaraway1:hpayit1' }),
          aiItem('Round', { aiId: 'hloopa', aiStatus: 'ready', aiAfter: 'hloopb' }),
          aiItem('And round', { aiId: 'hloopb', aiStatus: 'ready', aiAfter: 'hloopa' }),
        ],
      },
    ])
    const says = () => [...dom().querySelectorAll('.ai-head .ai-status')].map((e) => e.textContent)
    expect(says()).toEqual(['Asks you', 'Answer first: “Choose”', 'Answer first: “Choose”', 'Ready', 'Needs you: “Round”', 'Needs you: “And round”'])
    // the other note's: as the server says, once it does
    const film = { noteId: 'n1', title: '', folder: [], aiId: 'hfilm1', text: 'Film', state: 'waiting' as const, by: null, key: null, at: null, note: null, priority: null, yourAi: false, ask: false, after: [{ noteId: 'notefaraway1', text: 'Pay' }], why: [{ kind: 'todo' as const, noteId: 'notefaraway1', aiId: 'hpayit1', text: 'Pay', title: 'Far', note: null, again: false }] }
    aiQueueStore.set({ q: { items: [film], automations: { onReady: [], running: [] } } })
    expect(says()[3]).toBe('Needs you: “Pay”')
    aiQueueStore.set({ q: null })
    expect(says()[3]).toBe('Ready')
  })

  it('comes again at the end of a long item, where you finish reading, with the next step in one tap', () => {
    const NEEDS = { ...DONE, aiId: 'aih2', aiNeeds: 'try it' }
    make([{ type: 'taskList', content: [aiItem('Fix it', READY), aiItem('Long '.repeat(80), NEEDS)] }])
    const feet = dom().querySelectorAll<HTMLElement>('.ai-foot')
    // a short one's header is right there
    expect(feet.length).toBe(1)
    expect(feet[0].querySelector('.ai-status')?.textContent).toBe('For you')
    const got: unknown[] = []
    dom().addEventListener('ai-quick', (e) => got.push((e as CustomEvent).detail))
    feet[0].querySelector<HTMLElement>('.ai-foot-act')!.click()
    expect(got).toEqual([{ aiId: 'aih2', act: 'handled' }])
    const acts = () => [...dom().querySelectorAll('.ai-foot .ai-foot-act')].map((b) => b.textContent)
    expect(acts()).toEqual(['Mark handled', 'Save for later'])
    // saved for later: calm, with the reason
    editor!.commands.setContent({ type: 'doc', content: [{ type: 'taskList', content: [aiItem('Long '.repeat(80), { ...NEEDS, aiLater: 1, aiLaterWhy: 'needs an account' })] }] })
    expect(dom().querySelector('.ai-status.later')?.textContent).toBe('For later: needs an account')
    expect(acts()).toEqual(['Bring back'])
  })

  it('a finger’s tap acts once and is kept from the note (no cursor, no keyboard); a scroll is not a tap', () => {
    make([{ type: 'taskList', content: [aiItem('Fix it', READY)] }])
    let opened = 0
    dom().addEventListener('ai-pill', () => opened++)
    const b = head().querySelector<HTMLElement>('.ai-head-pri')!
    const touch = (type: string, y: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true })
      const at = [{ clientX: 5, clientY: y }]
      Object.assign(e, type === 'touchend' ? { touches: [], changedTouches: at } : { touches: at, changedTouches: at })
      b.dispatchEvent(e)
      return e
    }
    touch('touchstart', 5)
    expect(touch('touchend', 6).defaultPrevented).toBe(true)
    expect(opened).toBe(1)
    touch('touchstart', 5)
    touch('touchend', 60)
    expect(opened).toBe(1)
  })

  it('its buttons say which to-do was tapped', () => {
    make([{ type: 'taskList', attrs: { kind: 'ai' }, content: [aiItem('Fix it', READY)] }])
    const got: [string, unknown][] = []
    for (const type of ['ai-pill', 'ai-item-menu']) dom().addEventListener(type, (e) => got.push([type, (e as CustomEvent).detail]))
    head().querySelector<HTMLElement>('.ai-status')!.click()
    head().querySelector<HTMLElement>('.ai-head-pri')!.click()
    head().querySelector<HTMLElement>('.ai-head-more')!.click()
    expect(got[0]).toEqual(['ai-pill', { aiId: 'aih1' }])
    expect(got[1]).toEqual(['ai-pill', { aiId: 'aih1', order: true }])
    // the position just inside the item
    expect(got[2][1]).toMatchObject({ item: posIn('Fix it') - 1 })
  })
})

describe('when replies were written', () => {
  const at = new Date(2026, 11, 20, 14, 43).getTime()
  const line = (t: string, replyAt: number | null, extra: object[] = []) => ({ ...p(t, extra), attrs: { replyAt } })
  const item = (attrs: Record<string, unknown>, lines: object[]) => [{ type: 'taskList', content: [{ type: 'taskItem', attrs, content: [p('Fix'), ...lines] }] }]
  const times = () => [...dom().querySelectorAll<HTMLElement>('.ai-reply-when')].map((e) => [e.textContent, e.classList.contains('mine') ? 'mine' : 'theirs'])

  it('keeps each model with its own reply even within one minute', () => {
    const signed = (by: string) => line('✅ ', at, [{ ...text(by + ':'), marks: [{ type: 'italic' }] }, text(' Done')])
    make(item(DONE, [signed('Claude Sonnet'), signed('Codex gpt-5'), line('👉 For you: try it', at)]))
    expect(times()).toEqual([[`${whenLabel(at)} · Claude Sonnet`, 'theirs'], [`${whenLabel(at)} · Codex gpt-5`, 'theirs']])
  })

  it('says it above each, once for lines written together', () => {
    make(item(DONE, [line('✅ Done', at), line('👉 For you: try it', at), line('💬 Follow-up: more', at + 120_000)]))
    expect(times()).toEqual([[whenLabel(at), 'theirs'], [whenLabel(at + 120_000), 'mine']])
    expect(dom().querySelector('.ai-reply-when')!.nextElementSibling!.textContent).toBe('✅ Done')
  })

  it('older replies: the result note’s date, or when the to-do finished; else nothing', () => {
    const id = createNote(workspaceDoc, { title: 'Result: Fix' })
    const made = (workspaceDoc.getMap('notes').get(id) as { get(k: string): number }).get('createdAt')
    const link = { type: 'noteLink', attrs: { noteId: id, title: 'Result: Fix' } }
    make(item({ ...DONE, aiAt: at }, [p('✅ First'), p('💬 Follow-up: x'), p('✅ Second'), p('and more → ', [link]), p('💬 Follow-up: y'), p('✅ Third')]))
    expect(times()).toEqual([[whenLabel(made), 'theirs'], [whenLabel(at), 'theirs']])
  })

  it('an older reply that only mentions a result note doesn’t take its date; its commit after its own link is fine', () => {
    const id = createNote(workspaceDoc, { title: 'Result: Fix' })
    const link = { type: 'noteLink', attrs: { noteId: id, title: 'Result: Fix' } }
    make(item(DONE, [p('✅ Builds on → ', [link, text(' from before')])]))
    expect(times()).toEqual([])
    editor!.destroy()
    make(item(DONE, [p('✅ Done → ', [link, text(' · committed 96fbbd9 pushed to main')])]))
    expect(times()).toHaveLength(1)
  })

  it('your own follow-up gets the time it was sent', () => {
    make(item(DONE, [p('✅ Done')]))
    followUp(editor!, 'ai1', 'one more thing')
    expect(times()).toEqual([[whenLabel(Date.now()), 'mine']])
  })

  it('names today and yesterday', () => {
    const now = new Date(2026, 11, 24, 9).getTime()
    expect(whenLabel(new Date(2026, 11, 24, 2, 43).getTime(), now)).toMatch(/^Today /)
    expect(whenLabel(new Date(2026, 11, 23, 23, 59).getTime(), now)).toMatch(/^Yesterday /)
    expect(whenLabel(at, now)).not.toContain('2026')
    expect(whenLabel(new Date(2025, 11, 24).getTime(), now)).toContain('2025')
  })

  it('a result note says when it was finished under its title; another note doesn’t', () => {
    const h = { type: 'heading', attrs: { level: 1 }, content: [text('Result: Fix')] }
    const link = { type: 'noteLink', attrs: { noteId: 'n', title: 'Prompts' } }
    make([h, p('What I did'), line('Written by Claude for the to-do ', at, [link])])
    expect(dom().querySelector('h1')!.nextElementSibling!.textContent).toBe(`Finished ${fullWhen(at)}`)
    editor!.destroy()
    make([h, p('Which one?'), line('Asked by Claude for the to-do ', at, [link])])
    expect(dom().querySelector('.result-when')!.textContent).toBe(`Asked ${fullWhen(at)}`)
    editor!.destroy()
    make([h, p('What I did')])
    expect(dom().querySelector('.result-when')).toBeNull()
  })
})

describe('web addresses in replies', () => {
  const found = (t: string) => addressesIn(t).map((a) => t.slice(a.from, a.to))
  it('are found without the punctuation around them', () => {
    expect(found('see https://a.example/x?b=1&c=2. Then (https://b.example/y), www.c.example!')).toEqual(['https://a.example/x?b=1&c=2', 'https://b.example/y', 'www.c.example'])
    expect(found('https://en.example/wiki/Foo_(bar)')).toEqual(['https://en.example/wiki/Foo_(bar)'])
    expect(found('https:// and www. and http://...')).toEqual([])
    expect(addressesIn('www.c.example')[0].href).toBe('https://www.c.example')
  })

  it('are links on screen, also after a line break, and plain text in the note', () => {
    make([{ type: 'taskList', content: [aiItem('Fix https://not.example/a', DONE)] }])
    followUp(editor!, 'ai1', 'made a to-do:\nhttps://notes.example/#note=note0001&item=todo0001')
    const links = [...dom().querySelectorAll<HTMLAnchorElement>('.ai-reply a[href]')]
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([Array(2).fill('https://notes.example/#note=note0001&item=todo0001')])
    expect(JSON.stringify(editor!.getJSON())).not.toContain('"link"')
  })
})

it('a link to a to-do opens the folded section it’s in', () => {
  const head = (t: string) => ({ type: 'heading', attrs: { level: 2 }, content: [text(t)] })
  make([p('Trip'), head('Tools'), { type: 'taskList', content: [aiItem('Buy a saw', DONE)] }, head('Steps'), p('cut')])
  Element.prototype.scrollIntoView ??= () => {}
  dom().querySelector<HTMLElement>('.sec-fold')!.click()
  expect(dom().querySelectorAll('.sec-hidden')).toHaveLength(1)
  expect(goToItem(editor!, 'ai1', false)).toBe(true)
  expect(dom().querySelectorAll('.sec-hidden')).toHaveLength(0)
})

describe('Add item under an AI card', () => {
  const card = aiItem('Work', { aiStatus: 'done', aiId: 'work' })
  const add = () => Array.from(dom().querySelectorAll<HTMLButtonElement>('.item-add-button')).pop()!.click()
  it.each([true, false])('continues older cards and preserves ordinary tasks (mixed %s)', (mixed) => {
    const ed = make([{ type: 'taskList', content: mixed ? [aiItem('Mine', {}), card] : [card] }])
    add()
    add()
    expect(dom().querySelectorAll('.ai-card-draft')).toHaveLength(1)
    expect(ed.state.selection.$from.node(-2).attrs.kind).toBe('ai')
    if (mixed) expect(ed.state.doc.firstChild?.attrs.kind).toBeNull()
  })
  it('skips a checked blank row in an AI Task List', () => {
    make([{ type: 'taskList', attrs: { kind: 'ai' }, content: [
      { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph' }] },
    ] }])
    add()
    expect(dom().querySelectorAll('.ai-card-draft')).toHaveLength(1)
  })
})

it('shows what waits for your go-ahead as a card, until you take it on or hand it over', () => {
  const e = make([{ type: 'taskList', content: [
    aiItem('Filed', { aiId: 'filed1', aiFrom: 'n:x' }), aiItem('Mine', { aiId: 'mine1' }),
    { type: 'taskItem', attrs: { aiId: 'big1', aiStatus: 'working' }, content: [p('Big'), { type: 'taskList', content: [aiItem('Step', { aiId: 'step1', aiFrom: 'n:big1' })] }] },
  ] }])
  const cards = () => [...dom().querySelectorAll('.ai-card-go')]
  expect(cards()).toHaveLength(1)
  expect(cards()[0].querySelector('.ai-status.go')!.textContent).toBe('Waiting for your go-ahead')
  const buttons = () => [...dom().querySelectorAll('.ai-chat.ask .ai-chat-open')].map((b) => b.textContent)
  expect(buttons()).toEqual(['Do it', 'Ask about this', 'I’ll do it'])
  patchItem(e, 'filed1', { board: 'todo' })
  expect(cards()).toHaveLength(0)
  expect(buttons()).toEqual(['Do it', 'Ask about this'])
  patchItem(e, 'filed1', { aiStatus: 'ready', board: null })
  expect(cards()).toHaveLength(0)
  expect(dom().querySelectorAll('.ai-card-ready')).toHaveLength(1)
  // not for AI after all: yours, not asking again
  patchItem(e, 'filed1', cleared({ aiFrom: 'n:x' }, 'Filed'))
  expect(cards()).toHaveLength(0)
  expect(buttons()).toEqual(['Do it', 'Ask about this'])
})

it('keeps cards and replies aligned while typing above them and in task titles', () => {
  const e = make([p('Intro'), { type: 'taskList', content: [
    aiItem('Draft', {}), aiItem('Title', { aiId: 'a', aiStatus: 'done' }, ['✅ Result']),
  ] }])
  for (const line of ['Intro', 'Draft', 'Title']) {
    e.commands.setTextSelection(posIn(line))
    e.view.dispatch(e.state.tr.insertText('more '))
    expect(replies()[0].textContent).toContain('✅ Result')
    expect(replies()[0].closest('.ai-card')).toBeTruthy()
    expect(isOpen(replies()[0])).toBe(false)
  }
  e.commands.setTextSelection(posIn('✅ Result'))
  expect(isOpen(replies()[0])).toBe(true)
  e.view.dispatch(e.state.tr.insertText('plain '))
  expect(replies()).toHaveLength(0)
})
