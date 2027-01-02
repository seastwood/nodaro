import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { getContent, noteToMarkdown } from '@nodaro/core'
import { markdownToNodes } from '../src/importNotes'
import { sharePage } from '../src/shares'
import { htmlToMarkdown } from '../src/webImport'

const noteFrom = (md: string) => {
  const doc = new Y.Doc()
  const nodes = markdownToNodes(md, { noteId: () => null, attach: () => null } as unknown as Parameters<typeof markdownToNodes>[1])
  getContent(doc).insert(0, nodes)
  return doc
}

describe('coloured boxes', () => {
  it('come in from Markdown and go out the same', () => {
    const md = 'T\n\n> [!WARNING] Very *hot*\n> Wear **gloves**\n>\n> always\n>\n> - a\n> - b\n\n> [!NOTE]\n> x\n\n> plain\n'
    const doc = noteFrom(md)
    expect((getContent(doc).get(1) as Y.XmlElement).length).toBe(4)
    expect(noteToMarkdown(doc)).toBe(md)
  })

  it('are boxes on a shared page, the mark left out', () => {
    const html = sharePage('/s/x', 'T', noteFrom('T\n\n> [!WARNING] <b>Hot\n> x\n\n> [!TIP]\n> y\n\n> [!QUOTE]\n> z\n\n> [!NOTES]\n> hush\n\n- [ ] do'), 0).split('<div class="note">')[1]
    expect(html).toContain('<blockquote class="note-box box-warning"><p class="box-title">Warning: ')
    expect(html).toContain('<blockquote class="note-box box-tip"><p class="box-title">Tip</p><p>y</p></blockquote>')
    // (a to-do's tick has the class "box")
    expect(sharePage('/s/x', 'T', noteFrom('T'), 0)).not.toMatch(/[\n}] *\.box[ ,>{]/)
    expect(html).not.toMatch(/\[!(WARNING|TIP)/)
    expect(html).toMatch(/<blockquote><p>\[!QUOTE\]/)
    expect(html).not.toMatch(/NOTES|hush/)
  })

  it('are kept from manuals on the web', () => {
    const md = (html: string) => htmlToMarkdown(`<html><body><article><p>Before</p>${html}<p>After</p></article></body></html>`, () => null).split('Before\n\n')[1].split('\n\nAfter')[0]
    // Sphinx, GitHub, Docusaurus, MkDocs with a title, VitePress, AsciiDoc
    expect(md('<div class="admonition warning"><p class="admonition-title">Warning</p><p>Hot</p><ul><li>a</li></ul></div>')).toBe('> [!WARNING]\n> Hot\n>\n> - a')
    expect(md('<div class="markdown-alert markdown-alert-tip"><p class="markdown-alert-title"><svg width="16" height="16"></svg>Tip</p><p>Salt</p></div>')).toBe('> [!TIP]\n> Salt')
    expect(md('<div class="theme-admonition theme-admonition-danger admonition_x alert alert--danger"><div class="admonitionHeading_y"><span class="admonitionIcon_z"></span>danger</div><div class="admonitionContent_w"><p>Shock</p></div></div>')).toBe('> [!DANGER]\n> Shock')
    expect(md('<div class="admonition note"><p class="admonition-title">Read this</p><p>x</p></div>')).toBe('> [!NOTE] Read this\n> x')
    expect(md('<div class="tip custom-block"><p class="custom-block-title">TIP</p><p>x</p></div>')).toBe('> [!TIP]\n> x')
    expect(md('<div class="admonitionblock caution"><table><tr><td class="icon"><i class="fa icon-caution" title="Caution"></i></td><td class="content"><p>x</p></td></tr></table></div>')).toBe('> [!CAUTION]\n> x')
    // the title of a box inside, or of its code, isn't its own
    expect(md('<div class="admonition note"><p>Outer</p><div class="admonition warning"><p class="admonition-title">Hot oil</p><p>inner</p></div></div>')).toBe('> [!NOTE]\n> Outer\n>\n> > [!WARNING] Hot oil\n> > inner')
    expect(md('<div class="admonition note"><div class="admonition warning"><p class="admonition-title">Hot oil</p><p>inner</p></div></div>')).toBe('> [!NOTE]\n> > [!WARNING] Hot oil\n> > inner')
    expect(md('<div class="alert alert-info"><p>Run this:</p><div class="code-title">app.js</div><pre>x</pre></div>')).toContain('app.js\n>\n> ```')
    // not one: an unknown kind, and a page's own "note" class
    expect(md('<div class="alert"><p>x</p></div>')).toBe('x')
    expect(md('<div class="note"><p>x</p></div>')).toBe('x')
  })
})
