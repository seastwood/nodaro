import { expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { makeDeck } from './powerPoint'
vi.mock('./sync', () => ({ sync: {} }))
vi.mock('./workspace', () => ({}))

it('writes editable slides with embedded pictures, tables and private presenter notes', async () => {
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
  const row = { type: 'tableRow', content: ['Red', 'Blue'].map(s => ({ type: 'tableCell', content: [p(s)] })) }
  const { deck } = await makeDeck([
    p('Talk'), { type: 'horizontalRule' }, { ...p('Colours'), type: 'heading' },
    { type: 'orderedList', attrs: { start: 5 }, content: [{ type: 'listItem', content: [p('Start'), { type: 'image' }] }] }, { type: 'table', content: [row] },
    { type: 'blockquote', content: [p('[!NOTES]'), p('Private & quiet'), { type: 'dueDate', attrs: { date: '2027-01-02' } }] },
  ], 'Fallback', async () => ({ data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', ratio: 1 }))
  const zip = await JSZip.loadAsync(await deck.write({ outputType: 'arraybuffer' }) as ArrayBuffer)
  expect(zip.file(/^ppt\/slides\/slide\d+.xml$/)).toHaveLength(2)
  const slide = await zip.file('ppt/slides/slide2.xml')!.async('string')
  expect(slide).toContain('Colours')
  expect(slide).toContain('<a:tbl>')
  expect(slide).toContain('Blue')
  expect(slide).toContain('5. Start')
  expect(slide).toContain('<p:pic>')
  expect(slide).not.toContain('Private')
  const notes = await zip.file('ppt/notesSlides/notesSlide2.xml')!.async('string')
  expect(notes).toContain('Private &amp; quiet')
  expect(notes).toContain('2027-01-02')
})
