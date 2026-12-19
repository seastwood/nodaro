import { Editor, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskList } from '@tiptap/extension-task-list'
import { afterEach, describe, expect, it, vi } from 'vitest'

// the app's stores aren't needed to draw a note's AI to-dos
vi.mock('../lib/sync', async () => {
  const Y = await import('yjs')
  return { sync: { open: vi.fn(), workspace: { doc: new Y.Doc(), loaded: Promise.resolve() } } }
})
vi.mock('../lib/putAway', () => ({ putAwayFinished: vi.fn(), countFinished: () => 0 }))

import { AiTaskItem } from './aiTask'

/** A stand-in for the note-link chip (noteLink.tsx needs the workspace). */
const NoteLink = Node.create({
  name: 'noteLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ id: { default: null }, title: { default: '' } }),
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

function make(content: object[], editable = true) {
  const element = document.createElement('div')
  document.body.append(element)
  editor = new Editor({
    element,
    editable,
    extensions: [StarterKit.configure({ undoRedo: false }), TaskList, AiTaskItem.configure({ nested: true }), NoteLink],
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
    make([{ type: 'taskList', content: [aiItem('Ask', { ...DONE, aiStatus: 'question' }, ['❓ Which one?', '💬 The red one'])] }])
    expect(replies().map(isOpen)).toEqual([false, false])
    editor!.commands.setTextSelection(posIn('❓') + 2)
    expect(replies().map(isOpen)).toEqual([true, false])
    editor!.commands.setTextSelection(posIn('💬') + 1)
    expect(replies().map(isOpen)).toEqual([false, true])
    editor!.commands.setTextSelection(posIn('Ask'))
    expect(replies().map(isOpen)).toEqual([false, false])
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
      return replies(editor.state.doc, { from: 0, to: 0 }, new Set()).find().map((d) => (d as unknown as { type: { attrs: { class: string } } }).type.attrs.class)
    }
    expect(classes('Run the update')).toEqual(['ai-reply theirs', 'ai-reply theirs needs open'])
    expect(classes(null)).toEqual(['ai-reply theirs', 'ai-reply theirs needs handled open'])
    editor.destroy()
  })
})
