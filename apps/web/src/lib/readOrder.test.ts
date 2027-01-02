import * as Y from 'yjs'
import { describe, expect, it, vi } from 'vitest'
import { getContent } from '@nodaro/core'

vi.mock('./attachments', () => ({ attachmentBlob: async () => null, attachmentUrl: async (id: string) => `blob:${id}` }))
vi.mock('./workspace', async () => ({ workspaceDoc: new (await import('yjs')).Doc(), getWorkspace: () => ({ openNotes: [] }) }))
const { lowerHeadings, sectionMarkdown } = await import('./sectionMarkdown')
const { documentHtml, noteContent, noteSection, noteSlides, splitTitle } = await import('./printNote')

const el = (name: string, attrs: Record<string, unknown> = {}, ...inside: (Y.XmlElement | Y.XmlText)[]) => {
  const e = new Y.XmlElement(name)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v as string)
  e.insert(0, inside)
  return e
}
const words = (t: string, marks?: object) => {
  const x = new Y.XmlText()
  x.insert(0, t, marks)
  return x
}
const doc = (...blocks: Y.XmlElement[]) => {
  const d = new Y.Doc()
  getContent(d).insert(0, blocks)
  return d
}

describe('a note as a section', () => {
  it('takes its first line as the title', async () => {
    const d = doc(el('paragraph'), el('paragraph', {}, words('Chapter & one')), el('paragraph', {}, words('Text', { bold: {} })))
    expect(await noteSection(d, 'x', 'screen')).toEqual({ title: 'Chapter &amp; one', body: '<p><strong>Text</strong></p>' })
    expect(splitTitle(noteContent(doc(el('image', { attachmentId: 'a' }), el('paragraph', {}, words('Under it')))))).toMatchObject({ title: null, rest: [{ type: 'image' }, { type: 'paragraph' }] })
    expect(await noteSection(doc(), '<b>', 'screen')).toEqual({ title: '&lt;b&gt;', body: '' })
  })

  it('keeps speaker notes off paper and out of books, and off the slides they are for', async () => {
    const said = el('blockquote', {}, el('paragraph', {}, words('[!NOTES]')), el('paragraph', {}, words('say <b>this</b>')))
    const how = el('blockquote', {}, el('paragraph', {}, words('[!SLIDE] two columns')))
    const d = doc(el('paragraph', {}, words('Talk')), el('heading', { level: 2 }, words('One')), how, el('paragraph', {}, words('shown')), said)
    for (const media of ['paper', 'book'] as const) expect((await noteSection(d, 'x', media)).body).toBe('<h2>One</h2><p>shown</p>')
    const read = (await noteSection(d, 'x', 'screen')).body
    expect(read).toContain('Speaker notes')
    expect(read).not.toContain('[!')
    expect(await noteSlides(d, 'x')).toEqual([
      { html: '<h1 class="present-title">Talk</h1>', notes: '', layout: 'title' },
      { html: '<h2>One</h2><div class="slide-columns"><p>shown</p></div>', notes: '<p>say &lt;b&gt;this&lt;/b&gt;</p>', layout: 'columns' },
    ])
  })

  it('lets nothing in a note become markup or script', async () => {
    const d = doc(
      el('paragraph', {}, words('T')),
      el('paragraph', {}, words('<img src=x onerror=alert(1)>', { link: { href: 'javascript:alert(1)' } })),
      el('heading', { level: '1><script>' }, words('h')),
      el('orderedList', { start: '1"><script>' }, el('listItem', {}, el('paragraph', {}, words('li')))),
      el('audio', { attachmentId: 'a"onerror="x', name: '<script>' }),
      el('video', { src: 'https://e.com/a.mp4"><script>', title: '"><script>' }),
      el('model3d', { title: '"><script>' }),
      el('paragraph', {}, el('noteLink', { noteId: '"><script>', title: '<script>' }), el('dueDate', { date: '<script>' })),
    )
    const { body } = await noteSection(d, '', 'screen')
    const page = new DOMParser().parseFromString(body, 'text/html')
    expect(page.querySelector('script, img, [onerror]')).toBeNull()
    expect([...page.querySelectorAll('a')].filter((a) => !/^https?:/.test(a.getAttribute('href')!))).toEqual([])
    expect(documentHtml('<x>', [{ title: '<y>', depth: 0 }])).not.toMatch(/<[xy]>/)
  })
})

describe('as one Markdown document', () => {
  it('puts each note under a heading, its own headings below that', () => {
    expect(sectionMarkdown('One\n\n# Part\n\n```\n# not a heading\n```\n\n## Deeper\n', true, 'x', 2)).toBe('## One\n\n### Part\n\n```\n# not a heading\n```\n\n#### Deeper')
    expect(sectionMarkdown('![Map](<1-01 Map.png>)\n\nText', false, 'Untitled', 3)).toBe('### Untitled\n\n![Map](<1-01 Map.png>)\n\nText')
    expect(sectionMarkdown('# Only', true, 'x', 2)).toBe('## Only')
    expect(lowerHeadings('###### six\n#tag', 2)).toBe('###### six\n#tag')
  })
})
