import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

vi.mock('../lib/sync', async () => {
  const Y = await import('yjs')
  return { sync: { workspace: { doc: new Y.Doc(), loaded: Promise.resolve() } } }
})
import { Boxes, setBox } from './boxes'
import { applyStyle } from './editorStyles'
import { FindInNote, findKey } from './find'
import { markdownToHtml } from '../lib/ai'

let made: Editor[] = []
afterEach(() => {
  made.forEach((e) => e.destroy())
  made = []
})
const p = (t = '') => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) })
const quote = (...content: object[]) => ({ type: 'blockquote', content })
const note = (content: object[] | string) => {
  const e = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: [StarterKit.configure({ trailingNode: false }), Boxes, FindInNote], content: typeof content === 'string' ? content : { type: 'doc', content } })
  made.push(e)
  return e
}
const blocks = (e: Editor) => JSON.parse(JSON.stringify(e.getJSON().content))
const at = (e: Editor, text: string) => {
  let pos = -1
  e.state.doc.descendants((n, x) => void (n.isText && pos < 0 && n.text!.includes(text) && (pos = x + n.text!.indexOf(text))))
  return pos
}
const q = (e: Editor, s: string) => e.view.dom.querySelector<HTMLElement>(s)

describe('coloured boxes', () => {
  it('draws one over a quote that says so, and leaves the note alone', () => {
    const content = [p('T'), quote(p('[!WARNING] Hot'), p('Wear gloves')), quote(p('[!QUOTE]')), quote(p('said'))]
    const e = note(content)
    expect(e.view.dom.querySelectorAll('.note-box').length).toBe(1)
    expect(q(e, '.box-warning .box-head .box-name')!.firstChild!.textContent).toBe('Warning:')
    expect(q(e, '.box-mark')!.textContent).toBe('[!WARNING] ')
    expect(blocks(e)).toEqual(content)
  })

  it('puts the chosen paragraphs in one', () => {
    const e = note([p('T'), p('one'), p('two'), p('end')])
    e.commands.setTextSelection({ from: at(e, 'one'), to: at(e, 'two') + 3 })
    setBox(e, 'tip')
    expect(blocks(e)).toEqual([p('T'), quote(p('[!TIP]'), p('one'), p('two')), p('end')])
    expect(e.state.selection.$from.parent.textContent).toBe('two')
  })

  it('starts an empty one on an empty line, the cursor in it', () => {
    const e = note([p('T'), p()])
    e.commands.setTextSelection(4)
    setBox(e, 'note')
    e.commands.insertContent('x')
    expect(blocks(e)).toEqual([p('T'), quote(p('[!NOTE]'), p('x'))])
  })

  it('keeps the title out, and goes under a list item’s line', () => {
    const e = note([p('T')])
    setBox(e, 'note')
    expect(blocks(e)).toEqual([p('T'), quote(p('[!NOTE]'), p())])
    const f = note([p('T'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('a')] }] }])
    f.commands.setTextSelection(at(f, 'a') + 1)
    setBox(f, 'note')
    expect(blocks(f)[1].content[0].content).toEqual([p('a'), quote(p('[!NOTE]'), p())])
  })

  it('takes the whole list when several items are chosen', () => {
    const list = { type: 'bulletList', content: [{ type: 'listItem', content: [p('a')] }, { type: 'listItem', content: [p('b')] }] }
    const e = note([p('T'), list])
    e.commands.setTextSelection({ from: at(e, 'a'), to: at(e, 'b') + 1 })
    setBox(e, 'important')
    expect(blocks(e)).toEqual([p('T'), quote(p('[!IMPORTANT]'), list)])
  })

  it('changes kind from its name, keeping the title; or becomes a quote', () => {
    const e = note([p('T'), quote(p('[!danger] Hot'), p('x'))])
    const pick = (v: string) => {
      const s = q(e, '.box-name select') as HTMLSelectElement
      s.value = v
      s.dispatchEvent(new Event('change'))
    }
    pick('tip')
    expect(blocks(e)[1]).toEqual(quote(p('[!TIP] Hot'), p('x')))
    pick('')
    expect(blocks(e)[1]).toEqual(quote(p('Hot'), p('x')))
    e.commands.setTextSelection(at(e, 'x'))
    applyStyle(e, 'box')
    expect(blocks(e)[1]).toEqual(quote(p('[!NOTE]'), p('Hot'), p('x')))
    applyStyle(e, 'quote')
    expect(blocks(e)[1]).toEqual(quote(p('Hot'), p('x')))
  })

  it('shows its first line while the cursor is there; Backspace there makes it a quote', () => {
    const e = note([p('T'), quote(p('[!TIP]'), p('x'))])
    expect(q(e, '.box-head.open')).toBeNull()
    e.commands.setTextSelection(at(e, '[!TIP]') + 6)
    expect(q(e, '.box-head.open')).not.toBeNull()
    e.commands.keyboardShortcut('Backspace')
    expect(blocks(e)[1]).toEqual(quote(p('x')))
  })

  it('Find skips the hidden mark', () => {
    const e = note([p('T'), quote(p('[!NOTE] a note'), p('note'))])
    e.commands.setFindQuery('note')
    expect(findKey.getState(e.state)!.matches.length).toBe(2)
  })

  it('reads Markdown, the first line on its own', () => {
    const e = note(markdownToHtml('T\n\n> [!WARNING] Very *hot*\n> Wear **gloves**\n> always\n>\n> - a\n\n> [!NOTE]\n> x\n\n> plain\n> quote'))
    const [, warn, n, plain] = blocks(e)
    expect(warn.content[0].content.map((x: { text: string }) => x.text).join('')).toBe('[!WARNING] Very hot')
    expect(warn.content[1].content[1]).toEqual({ type: 'text', text: 'gloves', marks: [{ type: 'bold' }] })
    expect(warn.content[2].type).toBe('bulletList')
    expect(n).toEqual(quote(p('[!NOTE]'), p('x')))
    expect(plain.content.length).toBe(1)
    expect(e.view.dom.querySelectorAll('.note-box').length).toBe(2)
  })

  it('stays when an app without boxes edits the note', () => {
    const d = new Y.Doc()
    const open = (...more: (typeof Boxes)[]) => {
      const e = new Editor({ extensions: [StarterKit.configure({ undoRedo: false, trailingNode: false }), Collaboration.configure({ document: d, field: 'content' }), ...more] })
      made.push(e)
      return e
    }
    const mine = open(Boxes)
    mine.commands.setContent({ type: 'doc', content: [p('T'), quote(p('[!WARNING]'), p('hot'))] })
    const old = open()
    old.commands.insertContentAt(at(old, 'hot'), 'very ')
    expect(blocks(mine)).toEqual([p('T'), quote(p('[!WARNING]'), p('very hot'))])
    expect(q(mine, '.box-warning')).not.toBeNull()
  })
})
