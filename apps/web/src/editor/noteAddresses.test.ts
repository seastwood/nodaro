// @vitest-environment jsdom
import { Editor, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/search', () => ({ knowsItem: () => false }))
vi.mock('../lib/workspace', async () => ({
  workspaceDoc: new (await import('yjs')).Doc(),
  knowsNote: (id: string) => id === 'mynote01',
  noteDetails: (id: string) => (id === 'mynote01' ? { title: 'Shed plan', trashedAt: null } : null),
}))
vi.mock('../lib/liveItems', () => ({ savedWords: (_id: string, label: string, title: string) => ({ label, title }) }))
vi.mock('../lib/connectLink', () => ({ applyConnectData: () => false }))

import { NoteAddresses } from './noteAddresses'

const attrs = ['noteId', 'title', 'label', 'find', 'item', 'auto']
const NoteLink = Node.create({
  name: 'noteLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => Object.fromEntries(attrs.map((a) => [a, { default: null }])),
  renderHTML: () => ['span'],
})

let editor: Editor | null = null
afterEach(() => (editor?.destroy(), (editor = null)))

function paste(text: string, html = '', content = '<p></p>', select = false) {
  editor = new Editor({ element: document.createElement('div'), extensions: [StarterKit, NoteLink, NoteAddresses], content })
  if (select) editor.commands.selectAll()
  else editor.commands.focus('end')
  const event = new Event('paste') as ClipboardEvent
  if (html) editor.view.pasteHTML(html, event)
  else editor.view.pasteText(text, event)
  const links: Record<string, unknown>[] = []
  editor.state.doc.descendants((n) => void (n.type.name === 'noteLink' && links.push(n.attrs)))
  return { links, text: editor.state.doc.textContent }
}

describe('pasting the address of a note', () => {
  it('makes a note link, whatever the domain or IP', () => {
    for (const at of ['https://old.example', 'http://192.168.1.20:8787'])
      expect(paste(`${at}/#note=mynote01`)).toMatchObject({ links: [{ noteId: 'mynote01', title: 'Shed plan' }], text: '' })
  })
  it('makes a to-do link, and keeps the words around it', () => {
    expect(paste('See http://10.0.0.2/#note=mynote01&item=todo0001, then go')).toMatchObject({ links: [{ noteId: 'mynote01', item: 'todo0001', auto: true }], text: 'See , then go' })
  })
  it('leaves the punctuation after it in the text', () => {
    expect(paste('(http://10.0.0.2/#note=mynote01&find=Pay%20rent), then')).toMatchObject({ links: [{ noteId: 'mynote01', find: 'Pay rent' }], text: '(), then' })
  })
  it('leaves notes that aren’t here, other addresses and code alone', () => {
    for (const t of ['https://elsewhere.example/#note=note0001', 'https://old.example/#note=mynote01&x=1', 'https://example.com/']) expect(paste(t)).toEqual({ links: [], text: t })
    expect(paste('https://old.example/#note=mynote01', '', '<pre><code>x</code></pre>').links).toEqual([])
  })
  it('takes a link that shows its address, not one with words of its own', () => {
    const a = 'https://old.example/#note=mynote01'
    expect(paste('', `<p><a href="${a}">${a}</a></p>`).links).toHaveLength(1)
    expect(paste('', `<p><a href="${a}">the plan</a></p>`)).toEqual({ links: [], text: 'the plan' })
  })
  it('over selected words: doesn’t replace the address with a link to the note', () => {
    expect(paste('https://old.example/#note=mynote01', '', '<p>the plan</p>', true).links).toEqual([])
  })
})
