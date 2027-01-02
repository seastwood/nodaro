import PptxGenJS from 'pptxgenjs'
import type { JSONContent as Block } from '@tiptap/core'
import type { Doc } from 'yjs'
import { cutSlides, columnSplit, layoutOf, slideHead } from './slides'
import { inkSvg, splitTitle, noteContent } from './printNote'
import { attachmentBlob } from './attachments'
import { drawingPng, safeFileName } from './noteBundle'
import { saveBlob } from './files'

function words(n: Block): string {
  if (n.type === 'hardBreak') return '\n'
  if (n.type === 'dueDate') return String(n.attrs?.date ?? '')
  if (n.text) return n.text
  const children = n.content ?? []
  if (n.type?.endsWith('List')) return children.map((item, i) => (n.type === 'orderedList' ? (i + Number(n.attrs?.start ?? 1)) + '. ' : '• ') + words(item)).join('\n')
  if (children.length) return children.map(words).join(['paragraph', 'heading', 'codeBlock'].includes(n.type ?? '') ? '' : '\n')
  return String(n.attrs?.label || n.attrs?.title || n.attrs?.name || n.attrs?.alt || '')
}

const picture = (n: Block) => n.type === 'drawing' || n.type === 'image'

// Convert browser image formats to PNG and fit without stretching.
async function raster(blob: Blob, overlay?: (aspect: number) => string) {
  const image = new Image()
  image.src = URL.createObjectURL(blob)
  try {
    await image.decode()
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const svg = overlay?.(image.naturalHeight / image.naturalWidth)
    if (svg) {
      const ink = new Image()
      ink.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
      await ink.decode()
      context.drawImage(ink, 0, 0, canvas.width, canvas.height)
    }
    return { data: canvas.toDataURL(), ratio: canvas.width / canvas.height }
  } finally {
    URL.revokeObjectURL(image.src)
  }
}

export async function makeDeck(content: Block[], fallback: string, load: (n: Block) => Promise<Awaited<ReturnType<typeof raster>> | null>) {
  const deck = new PptxGenJS()
  deck.layout = 'LAYOUT_WIDE'
  deck.author = 'Nodaro'
  const { title, rest } = splitTitle(content)
  const { intro, slides } = cutSlides(rest)
  const cover = { type: 'heading', content: title ?? [{ text: fallback }] }
  let missing = 0
  for (const part of [{ ...intro, nodes: [cover, ...intro.nodes] }, ...slides]) {
    const slide = deck.addSlide()
    const notes = part.notes.map(words).join('\n')
    if (notes) slide.addNotes(notes)
    const [head, body] = slideHead(part.nodes)
    const heading = head.map(words).join('\n')
    const top = heading ? 1.55 : 0.5
    if (heading) slide.addText(heading, {
      x: 0.6, y: body.length ? 0.25 : 1, w: 12.1, h: body.length ? 1.15 : 5.5,
      fontSize: body.length ? 34 : 46, bold: true, color: '163A54', align: body.length ? 'left' : 'center', fit: 'shrink',
    })

    async function column(nodes: Block[], x: number, w: number) {
      // Keep nested pictures adjacent to their list, quote or table.
      const picturesIn = (n: Block): Block[] => picture(n) ? [n] : (n.content ?? []).flatMap(picturesIn)
      const items = nodes.flatMap(n => [n, ...(n.content ?? []).flatMap(picturesIn)]).map(n => {
        const text = words(n)
        const rows = n.type === 'table' ? (n.content ?? []).map(row => (row.content ?? []).map(cell => ({ text: words(cell) }))) : []
        const weight = picture(n) ? 6 : rows.length || text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / (w * 6))), 0)
        return { n, text, rows, weight }
      })
      const total = items.reduce((sum, item) => sum + item.weight, 0)
      const unit = (7 - top) / total
      let y = top
      for (const { n, text, rows, weight } of items) {
        const h = unit * weight
        if (picture(n)) {
          const img = await load(n).catch(() => null)
          if (!img) missing++
          else {
            const width = Math.min(w, h * img.ratio)
            const height = width / img.ratio
            slide.addImage({ data: img.data, x: x + (w - width) / 2, y: y + (h - height) / 2, w: width, h: height })
          }
        } else if (rows.length && rows[0].length) {
          slide.addTable(rows, { x, y, w, h, autoPage: false, margin: 0.04, fontSize: Math.min(18, unit * 40), border: { color: 'A3BCC9', pt: 1 } })
        } else if (text) {
          slide.addText(text, { x, y, w, h, fontSize: 25, bold: n.type === 'heading', color: '243847', fit: 'shrink', margin: 0 })
        }
        y += h
      }
    }

    const layout = layoutOf(part)
    let at = layout === 'columns' ? columnSplit(body) || Math.ceil(body.length / 2) : 0
    if (layout === 'beside' && body.length) {
      const first = picture(body[0])
      body.sort((a, b) => Number(picture(b) === first) - Number(picture(a) === first))
      at = body.findIndex(n => picture(n) !== first)
    }
    if (at > 0 && at < body.length) {
      await column(body.slice(0, at), 0.6, 5.85)
      await column(body.slice(at), 6.85, 5.85)
    } else await column(body, 0.6, 12.1)
  }
  return { deck, missing }
}

export async function exportPowerPoint(doc: Doc, title: string) {
  const { deck, missing } = await makeDeck(noteContent(doc), title, async n => {
    const blob = n.type === 'drawing' ? await drawingPng(doc, n.attrs?.drawingId) : await attachmentBlob(n.attrs?.attachmentId)
    const ink = n.type === 'image' && n.attrs?.drawingId
    return blob && raster(blob, ink ? aspect => inkSvg(doc, ink, { overlay: { aspect } }) : undefined)
  })
  const data = await deck.write({ outputType: 'arraybuffer' }) as ArrayBuffer
  await saveBlob(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), safeFileName(title) + '.pptx')
  return missing
}
