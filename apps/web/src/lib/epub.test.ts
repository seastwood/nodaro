import * as Y from 'yjs'
import { describe, expect, it, vi } from 'vitest'
import { getContent, getStrokes } from '@nodaro/core'
import { makeEpub, type EpubBook } from './epub'

vi.mock('./attachments', () => ({ attachmentBlob: async () => null, attachmentUrl: async () => null }))
vi.mock('./workspace', async () => ({ workspaceDoc: new (await import('yjs')).Doc(), getWorkspace: () => ({ openNotes: [{ id: 'n2', title: 'Two' }] }) }))
const { noteSection } = await import('./printNote')

/** the files in a zip that isn't compressed */
function files(zip: Uint8Array): Map<string, string> {
  const v = new DataView(zip.buffer, zip.byteOffset)
  const out = new Map<string, string>()
  for (let at = 0; v.getUint32(at, true) === 0x04034b50; ) {
    const size = v.getUint32(at + 18, true)
    const name = v.getUint16(at + 26, true)
    const from = at + 30 + name + v.getUint16(at + 28, true)
    out.set(new TextDecoder().decode(zip.subarray(at + 30, at + 30 + name)), new TextDecoder().decode(zip.subarray(from, from + size)))
    at = from + size
  }
  return out
}
const html = (s: string) => new DOMParser().parseFromString(`<body>${s}</body>`, 'text/html').body
const jpg = { mime: 'image/jpeg' as const, data: new Uint8Array([1, 2]) }
const book = (o: Partial<EpubBook> = {}): EpubBook => ({
  id: 'nodaro-x',
  title: 'Salt & <Light>',
  author: 'Ada "A" Lovelace',
  language: 'en-US',
  cover: { ...jpg, name: 'cover.jpg' },
  pictures: [{ ...jpg, name: 'picture-1.jpg' }],
  chapters: [
    { file: 'chapter-1.xhtml', title: 'Part & one', depth: 0 },
    { file: 'chapter-2.xhtml', title: 'In it', depth: 1, body: html('<p>a&nbsp;b<br>c \u0001\ud800</p><figure><img src="picture-1.jpg" alt="x"></figure><hr>') },
    { file: 'chapter-3.xhtml', title: 'After', depth: 0, body: html('<p><a href="chapter-2.xhtml">In it</a></p>') },
  ],
  ...o,
})

describe('an EPUB', () => {
  it('has coloured boxes by name', async () => {
    const doc = new Y.Doc()
    const quote = new Y.XmlElement('blockquote')
    quote.insert(0, ['[!WARNING] Hot', 'x'].map((t) => {
      const line = new Y.XmlElement('paragraph')
      line.insert(0, [new Y.XmlText(t)])
      return line
    }))
    const title = new Y.XmlElement('paragraph')
    title.insert(0, [new Y.XmlText('T')])
    getContent(doc).insert(0, [title, quote])
    expect((await noteSection(doc, 'T', 'book')).body).toContain('<blockquote class="note-box box-warning"><p class="box-title">Warning: Hot</p><p>x</p></blockquote>')
  })

  it('has formulas as MathML, which the book says, and diagrams named to be made into pictures', async () => {
    const doc = new Y.Doc()
    const code = (language: string, t: string) => {
      const el = new Y.XmlElement('codeBlock')
      el.setAttribute('language', language)
      el.push([new Y.XmlText(t)])
      return el
    }
    getContent(doc).push([code('math', '\\frac{a}{b}'), code('mermaid', 'mindmap\n  root((A))'), code('js', 'a < b'), code('mermaid', 'nothing')])
    const { body } = await noteSection(doc, 'T', 'book')
    expect(body).toContain('<mfrac>')
    expect(body).toMatch(/<figure class="diagram"><img data-diagram="data:image\/svg\+xml[^"]+" width="\d+" alt="Diagram">/)
    // (code isn't coloured, and what can't be drawn is its text)
    expect(body).toContain('<pre><code>a &lt; b</code></pre>')
    expect(body).toContain('<pre><code>nothing</code></pre>')
    const all = files(makeEpub(book({ chapters: [{ file: 'chapter-1.xhtml', title: 'M', depth: 0, body: html(body.replace(/<figure.*?<\/figure>/, '')) }] })))
    const page = new DOMParser().parseFromString(all.get('EPUB/chapter-1.xhtml')!, 'application/xml')
    expect(page.querySelector('parsererror')).toBeNull()
    expect(page.getElementsByTagNameNS('http://www.w3.org/1998/Math/MathML', 'mfrac')).toHaveLength(1)
    expect(all.get('EPUB/book.opf')).toContain('href="chapter-1.xhtml" media-type="application/xhtml+xml" properties="mathml"')
  })

  it('starts with its type, and every page in it is valid XML that the book lists', () => {
    const all = files(makeEpub(book()))
    expect([...all][0]).toEqual(['mimetype', 'application/epub+zip'])
    for (const [name, text] of all) {
      if (!/\.(xhtml|opf|ncx|xml)$/.test(name)) continue
      const doc = new DOMParser().parseFromString(text, 'application/xml')
      expect(doc.querySelector('parsererror'), name).toBeNull()
    }
    const opf = new DOMParser().parseFromString(all.get('EPUB/book.opf')!, 'application/xml')
    const listed = [...opf.getElementsByTagName('item')].map((i) => `EPUB/${i.getAttribute('href')}`)
    expect(listed.sort()).toEqual([...all.keys()].filter((n) => n.startsWith('EPUB/') && n !== 'EPUB/book.opf').sort())
    const ids = [...opf.getElementsByTagName('item')].map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect([...opf.getElementsByTagName('itemref')].every((r) => ids.includes(r.getAttribute('idref')!))).toBe(true)
    expect(opf.getElementsByTagName('dc:title')[0].textContent).toBe('Salt & <Light>')
    expect(opf.getElementsByTagName('dc:creator')[0].textContent).toBe('Ada "A" Lovelace')
  })
  it('puts what’s in a part under it in the contents', () => {
    const nav = new DOMParser().parseFromString(files(makeEpub(book())).get('EPUB/nav.xhtml')!, 'application/xml')
    const top = [...nav.querySelector('nav > ol')!.children]
    expect(top.map((li) => li.querySelector('a')!.textContent)).toEqual(['Part & one', 'After'])
    expect([...top[0].querySelectorAll(':scope > ol a')].map((a) => a.textContent)).toEqual(['In it'])
  })
  it('works without a cover, an author or notes in a part', () => {
    const all = files(makeEpub(book({ cover: null, author: '', pictures: [], chapters: [{ file: 'a.xhtml', title: 'Empty part', depth: 0 }] })))
    expect(all.has('EPUB/cover.xhtml')).toBe(false)
    expect(all.get('EPUB/book.opf')).not.toMatch(/cover|creator/)
  })
})

it('a note for a book names its pictures and links, and writes nothing about pictures still to be made', async () => {
  const d = new Y.Doc()
  const el = (name: string, attrs: Record<string, string>) => {
    const e = new Y.XmlElement(name)
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
    return e
  }
  getContent(d).insert(0, [
    el('image', { attachmentId: 'a"b', drawingId: 'over', alt: '<x>' }),
    el('drawing', { drawingId: 'd' }),
    el('drawing', { drawingId: 'empty' }),
    el('picture', { asked: 'a cat' }),
    el('file', { attachmentId: 'f', name: 'notes.pdf' }),
    el('noteLink', { noteId: 'n2' }),
  ])
  const stroke = { id: 's', tool: 'pen' as const, color: '#000', size: 4, pts: [10, 10, 1, 50, 50, 1] }
  getStrokes(d, 'd').push([stroke])
  getStrokes(d, 'over').push([stroke])
  const body = html((await noteSection(d, 'x', 'book')).body)
  expect([...body.querySelectorAll('img')].map((i) => ({ ...i.dataset }))).toEqual([{ picture: 'a"b', ink: 'over' }, { drawing: 'd' }])
  expect(body.textContent).not.toContain('cat')
  expect(body.querySelectorAll('[data-file]').length).toBe(1)
  expect(body.querySelector('a')!.dataset.note).toBe('n2')
  expect(body.querySelector('a')!.textContent).toBe('Two')
})
