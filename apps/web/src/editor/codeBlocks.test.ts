import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { CodeBlocks, LANGUAGES, insertDrawn, showCode } from './codeBlocks'
import { CodeCopy } from './codeCopy'
import { painterFor } from '../lib/codeColors'

let made: Editor[] = []
afterEach(() => {
  made.forEach((e) => e.destroy())
  made = []
  document.documentElement.removeAttribute('data-theme')
})
const p = (t = '') => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] })
const code = (language: string | null, t: string) => ({ type: 'codeBlock', attrs: { language }, content: t ? [{ type: 'text', text: t }] : [] })
const note = (content: object[], editable = true) => {
  const e = new Editor({ element: document.body.appendChild(document.createElement('div')), editable, extensions: [StarterKit, CodeCopy, CodeBlocks], content: { type: 'doc', content } })
  made.push(e)
  return e
}
const q = (e: Editor, s: string) => e.view.dom.querySelector<HTMLElement>(s)
const drawn = (e: Editor) => vi.waitFor(() => expect(q(e, 'pre.code-drawn .code-picture')).not.toBeNull(), 10_000)
const codePos = (e: Editor) => {
  let at = -1
  e.state.doc.descendants((n, pos) => void (n.type.name === 'codeBlock' && at < 0 && (at = pos)))
  return at
}

describe('code blocks with a language', () => {
  it('a formula shows instead of its text, which stays in the note', async () => {
    const e = note([p('T'), code('math', 'a^2'), p('end')])
    expect(q(e, '.code-drawn')).toBeNull()
    await drawn(e)
    expect(q(e, '.code-picture .katex')).not.toBeNull()
    expect(e.getJSON().content![1]).toEqual(code('math', 'a^2'))
  })

  it('a tap shows the text with the picture under it; another, or leaving, hides it', async () => {
    const e = note([p('T'), code('math', 'b^2'), p('end')])
    await drawn(e)
    q(e, '.code-picture')!.click()
    expect(q(e, '.code-drawn')).toBeNull()
    expect(e.state.selection.$from.parent.type.name).toBe('codeBlock')
    expect(q(e, 'pre + .code-picture.under .katex')).not.toBeNull()
    q(e, '.code-picture.under')!.click()
    expect(q(e, '.code-drawn')).not.toBeNull()
    q(e, '.code-picture')!.click()
    expect(q(e, '.code-drawn')).toBeNull()
    e.commands.setTextSelection(1)
    expect(q(e, '.code-drawn')).not.toBeNull()
  })

  it('read only: a tap shows and hides the text, and nothing can be chosen', async () => {
    const e = note([p('T'), code('math', 'c^2')], false)
    await drawn(e)
    q(e, '.code-picture')!.click()
    expect(q(e, '.code-drawn')).toBeNull()
    expect(q(e, '.code-lang')).toBeNull()
    q(e, '.code-picture.under')!.click()
    expect(q(e, '.code-drawn')).not.toBeNull()
  })

  it('a diagram is a picture, dark in a dark app', async () => {
    const e = note([p('T'), code('mermaid', 'flowchart LR\n  A --> B'), p()])
    await drawn(e)
    const img = q(e, '.code-picture img') as HTMLImageElement
    expect(img.src).toMatch(/^data:image\/svg/)
    expect(img.width).toBeGreaterThan(20)
    document.documentElement.dataset.theme = 'dark'
    await vi.waitFor(() => expect((q(e, '.code-picture img') as HTMLImageElement).src).not.toBe(img.src))
  })

  it('text that can’t be drawn shows, with why', async () => {
    const e = note([p('T'), code('mermaid', 'hello there'), p()])
    await vi.waitFor(() => expect(q(e, '.code-picture.wrong')?.textContent).toContain('The first line says'), 10_000)
    expect(q(e, '.code-drawn')).toBeNull()
    // put right: drawn, though the last try failed
    e.view.dispatch(e.state.tr.insertText('mindmap\n  root((A))', codePos(e) + 1, codePos(e) + 12))
    await drawn(e)
  })

  it('found in its text: it shows', async () => {
    const e = note([p('T'), code('math', 'd^2'), p()])
    await drawn(e)
    showCode(e.view, codePos(e) + 2)
    expect(q(e, '.code-drawn')).toBeNull()
    // the next thing found is elsewhere, or the cursor goes elsewhere
    showCode(e.view, 1)
    expect(q(e, '.code-drawn')).not.toBeNull()
    showCode(e.view, codePos(e) + 2)
    e.commands.setTextSelection(2)
    expect(q(e, '.code-drawn')).not.toBeNull()
  })

  it('the language is chosen on the block, and can be undone', async () => {
    const e = note([p('T'), code(null, 'const a = "b"'), p()])
    const select = q(e, '.code-lang') as HTMLSelectElement
    expect(select.value).toBe('')
    select.value = 'javascript'
    select.dispatchEvent(new Event('change'))
    expect(e.state.doc.child(1).attrs.language).toBe('javascript')
    await vi.waitFor(() => expect(q(e, '.tok-keyword')?.textContent).toBe('const'), 10_000)
    expect(q(e, '.tok-string')?.textContent).toBe('"b"')
    e.commands.undo()
    expect(e.state.doc.child(1).attrs.language).toBeNull()
    expect(q(e, '.tok-keyword')).toBeNull()
  })

  it('a language that isn’t in the list stays as it is', () => {
    const e = note([p('T'), code('haskell', 'x'), p()])
    expect((q(e, '.code-lang') as HTMLSelectElement).value).toBe('haskell')
  })

  it('every language in the list has colours', async () => {
    for (const [v] of LANGUAGES) if (v && v !== 'math' && v !== 'mermaid') expect(await painterFor(v), v).not.toBeNull()
  })

  it('a change from another device keeps the picture', async () => {
    const [a, b] = [new Y.Doc(), new Y.Doc()]
    a.on('update', (u) => Y.applyUpdate(b, u, 'remote'))
    b.on('update', (u, from) => from !== 'remote' && Y.applyUpdate(a, u, 'remote'))
    const open = (d: Y.Doc) => {
      const e = new Editor({ extensions: [StarterKit.configure({ undoRedo: false }), Collaboration.configure({ document: d, field: 'content' }), CodeBlocks] })
      made.push(e)
      return e
    }
    const one = open(a)
    one.commands.setContent({ type: 'doc', content: [p('T'), code('math', 'e^2'), p('end')] })
    const two = open(b)
    await drawn(two)
    one.commands.insertContentAt(1, 'more ')
    expect(two.state.doc.child(0).textContent).toBe('more T')
    expect(q(two, 'pre.code-drawn .katex')).not.toBeNull()
    // the diagram itself is changed there: the picture stays until the new one is made
    one.commands.setContent({ type: 'doc', content: [p('T'), code('mermaid', 'mindmap\n  root((A))'), p('end')] })
    await vi.waitFor(() => expect(q(two, 'pre.code-drawn img')).not.toBeNull(), 10_000)
    const before = (q(two, 'pre.code-drawn img') as HTMLImageElement).src
    one.commands.insertContentAt(codePos(one) + 1 + 'mindmap\n  root((A'.length, 'B')
    expect(two.state.doc.child(1).textContent).toContain('((AB))')
    expect(q(two, 'pre.code-drawn img')).not.toBeNull()
    await vi.waitFor(() => expect((q(two, 'pre.code-drawn img') as HTMLImageElement).src).not.toBe(before), 10_000)
  })

  it('a note with very many of them comes to rest', async () => {
    const e = note([p('T'), ...Array.from({ length: 230 }, (_, i) => code('mermaid', `mindmap\n  root((N${i}))`)), p()])
    await vi.waitFor(() => expect(e.view.dom.querySelectorAll('pre.code-drawn')).toHaveLength(230), 20_000)
    let changes = 0
    e.on('transaction', () => void changes++)
    await new Promise((r) => setTimeout(r, 400))
    expect(changes).toBe(0)
  }, 30_000)
})

describe('adding one', () => {
  it('on an empty line: in its place, the example selected', () => {
    const e = note([p('T'), p()])
    e.commands.setTextSelection(4)
    insertDrawn(e, 'math')
    expect(e.state.doc.content.content.map((n) => n.type.name)).toEqual(['paragraph', 'codeBlock', 'paragraph'])
    expect(e.state.doc.textBetween(e.state.selection.from, e.state.selection.to)).toBe(e.state.doc.child(1).textContent)
  })

  it('after the title, and after a line with text', () => {
    const e = note([p()])
    insertDrawn(e, 'mermaid')
    expect(e.state.doc.child(0).type.name).toBe('paragraph')
    expect(e.state.doc.child(1).attrs.language).toBe('mermaid')
    const f = note([p('T'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('one')] }] }, p('end')])
    f.commands.setTextSelection(7)
    insertDrawn(f, 'math')
    expect(f.state.doc.child(1).firstChild!.childCount).toBeGreaterThan(1)
    expect(f.state.doc.child(1).firstChild!.child(1).type.name).toBe('codeBlock')
  })
})
