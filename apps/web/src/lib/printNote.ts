import type { Editor, JSONContent } from '@tiptap/core'
import type * as Y from 'yjs'
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { getContent, getDrawingHeight, getNotes, getStrokes, getTranscripts, quizHtml, readCards, readNote, readQuestions, strokeSvg, unionBounds, videoInfo, DRAWING_WIDTH, canvasSvg, isCanvas, isSpeakerBox, type QuizQuestion, type SlideLayout } from '@nodaro/core'
import { attachmentBlob, attachmentUrl } from './attachments'
import { codeHtml } from './codeDraw'
import { boxIn, columnSplit, cutSlides, layoutOf, PICTURES, slideHead } from './slides'
import { getWorkspace, workspaceDoc } from './workspace'

/**
 * Print / PDF
 * ===========
 *
 * Builds a clean, self-contained HTML page of a note – text, checklists,
 * drawings (as vector graphics), pictures (with any ink drawn on them),
 * recordings with their transcripts – and prints it. On the web that's the
 * browser's print dialog (which offers "Save as PDF"); in the iOS app a
 * small native plugin turns it into a paginated PDF and opens the share
 * sheet (Files, Mail, Print, AirDrop…).
 *
 * The same HTML shows notes read in order as one page (components/ReadThrough.tsx): on the screen,
 * where recordings and videos play and links open. It goes into the app's own page there, so
 * everything from the note is escaped, checked or made a number first.
 */

/**
 * paper: everything inside the page itself. screen: pictures by address, sound and video to play.
 * book: pictures, drawings and links to notes only named (data-…), for lib/epubExport.ts to put in.
 */
type Media = 'paper' | 'screen' | 'book'

const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function inkSvg(doc: Y.Doc, drawingId: string, opts: { overlay?: { aspect: number } } = {}): string {
  if (!opts.overlay && isCanvas(doc, drawingId)) return canvasSvg(doc, drawingId, { className: 'drawing' })
  const strokes = getStrokes(doc, drawingId).toArray()
  if (!strokes.length) return ''
  const b = unionBounds(strokes)!
  const height = opts.overlay ? DRAWING_WIDTH * opts.overlay.aspect : Math.min(getDrawingHeight(doc, drawingId), b.y + b.h + 24)
  const seen = new Set<string>()
  const paths = [...strokes.filter((s) => s.tool === 'highlighter'), ...strokes.filter((s) => s.tool !== 'highlighter')]
    .map((s) => strokeSvg(s, esc(s.color), seen))
    .join('')
  const cls = opts.overlay ? 'ink-overlay' : 'drawing'
  return `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${DRAWING_WIDTH} ${Math.max(40, Math.round(height))}" preserveAspectRatio="xMinYMin meet">${paths}</svg>`
}

/** a web, mail or phone address, or null (never javascript: and the like) */
const safeHref = (href: unknown) => (/^(https?:|mailto:|tel:)/i.test(String(href ?? '').trim()) ? String(href).trim() : null)
const link = (href: string, inner: string) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`

/** a due date written out ("today" would be wrong tomorrow, on paper) */
const longDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  const at = new Date(y, m - 1, d)
  return Number.isNaN(at.getTime()) ? date : at.toLocaleDateString(undefined, { dateStyle: 'medium' })
}

async function picture(id: string, media: Media): Promise<{ url: string; aspect: number; size: string } | null> {
  let url: string | null
  if (media === 'screen') url = await attachmentUrl(id)
  else {
    const blob = await attachmentBlob(id)
    url =
      blob &&
      (await new Promise<string>((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result))
        r.onerror = () => reject(r.error)
        r.readAsDataURL(blob)
      }))
  }
  if (!url) return null
  const [w, h] = await new Promise<[number, number]>((resolve) => {
    const img = new Image()
    img.onload = () => resolve([img.naturalWidth, img.naturalHeight])
    img.onerror = () => resolve([0, 0])
    img.src = url!
  })
  // (on the screen its room is kept while it loads, so the text under it doesn't jump)
  return { url, aspect: w ? h / w : 1, size: media === 'screen' && w && h ? ` width="${w}" height="${h}"` : '' }
}

export async function render(nodes: JSONContent[] | undefined, doc: Y.Doc, media: Media = 'paper'): Promise<string> {
  let out = ''
  for (const n of nodes ?? []) out += await node(n, doc, media)
  return out
}

function marks(text: string, ms: JSONContent['marks']): string {
  let t = esc(text)
  for (const m of ms ?? []) {
    if (m.type === 'bold') t = `<strong>${t}</strong>`
    else if (m.type === 'italic') t = `<em>${t}</em>`
    else if (m.type === 'underline') t = `<u>${t}</u>`
    else if (m.type === 'strike') t = `<s>${t}</s>`
    else if (m.type === 'code') t = `<code>${t}</code>`
    else if (m.type === 'highlight') t = `<mark>${t}</mark>`
    else if (m.type === 'link') {
      const href = safeHref(m.attrs?.href)
      if (href) t = link(href, t)
    }
  }
  return t
}

async function node(n: JSONContent, doc: Y.Doc, media: Media): Promise<string> {
  const inner = () => render(n.content, doc, media)
  const transcripts = getTranscripts(doc)
  switch (n.type) {
    case 'text':
      return marks(n.text ?? '', n.marks)
    case 'hardBreak':
      return '<br>'
    case 'paragraph':
      return `<p>${(await inner()) || '&nbsp;'}</p>`
    case 'heading': {
      const level = Math.min(6, Math.max(1, Math.round(Number(n.attrs?.level)) || 1))
      return `<h${level}>${await inner()}</h${level}>`
    }
    case 'bulletList':
      return `<ul>${await inner()}</ul>`
    case 'orderedList':
      return `<ol start="${Math.round(Number(n.attrs?.start ?? 1)) || 1}">${await inner()}</ol>`
    case 'listItem':
      return `<li>${await inner()}</li>`
    case 'taskList':
      return `<ul class="tasks">${await inner()}</ul>`
    case 'taskItem':
      return `<li class="${n.attrs?.checked ? 'done' : ''}"><span class="box">${n.attrs?.checked ? '☑' : '☐'}</span><div>${await inner()}</div></li>`
    case 'blockquote':
      {
        const box = boxIn(n)
        const [line, ...rest] = n.content ?? []
        // (speaker notes and a slide's layout: not on paper or in a book, which others get to read)
        if (box?.kind === 'slide') return await render(rest, doc, media)
        if (box && isSpeakerBox(box.kind) && media !== 'screen') return ''
        if (!box) return `<blockquote>${await inner()}</blockquote>`
        const title = (await render(line.content, doc, media)).slice(box.length)
        return `<blockquote class="note-box box-${box.kind}"><p class="box-title">${box.label}${title ? `: ${title}` : ''}</p>${await render(rest, doc, media)}</blockquote>`
      }
    case 'codeBlock':
      return await codeHtml(n.attrs?.language, (n.content ?? []).map((c) => c.text ?? '').join(''), media)
    case 'horizontalRule':
      return '<hr>'
    case 'video': {
      // paper can't play it: its address
      const src = String(n.attrs?.src ?? '')
      if (!/^https?:\/\//.test(src)) return ''
      const title = String(n.attrs?.title || 'Video')
      if (media === 'screen' && videoInfo(src)?.provider === 'file') return `<video src="${esc(src)}" controls playsinline preload="metadata" title="${esc(title)}"></video>`
      return `<p>▶ ${esc(title)}: ${link(src, esc(src))}</p>`
    }
    case 'table':
      return `<table>${await inner()}</table>`
    case 'tableRow':
      return `<tr>${await inner()}</tr>`
    case 'tableHeader':
      return `<th>${await inner()}</th>`
    case 'tableCell':
      return `<td>${await inner()}</td>`
    case 'drawing': {
      if (media === 'book') return inkSvg(doc, n.attrs?.drawingId) ? `<figure class="drawing"><img data-drawing="${esc(n.attrs!.drawingId)}" alt="Drawing"></figure>` : ''
      const svg = inkSvg(doc, n.attrs?.drawingId)
      return svg ? `<figure class="drawing"${media === 'screen' ? ` data-drawing="${esc(n.attrs?.drawingId)}"` : ''}>${svg}</figure>` : ''
    }
    case 'image': {
      if (media === 'book') {
        const share = Number(n.attrs?.width)
        const ink = n.attrs?.drawingId && inkSvg(doc, n.attrs.drawingId, { overlay: { aspect: 1 } }) ? ` data-ink="${esc(n.attrs.drawingId)}"` : ''
        return `<figure${share > 0 ? ` class="sized" style="width:${Math.min(100, share)}%"` : ''}><img data-picture="${esc(n.attrs?.attachmentId ?? '')}"${ink} alt="${esc(n.attrs?.alt ?? '')}"></figure>`
      }
      const img = await picture(n.attrs?.attachmentId, media)
      if (!img) return '<p class="muted">[picture not downloaded to this device]</p>'
      // resized in the note: same share of the page width; otherwise its natural size (at most the page)
      const width = Number(n.attrs?.width)
      const sized = width > 0 ? `class="image" style="width:${Math.min(100, width)}%"` : 'class="image natural"'
      const ink = n.attrs?.drawingId ? inkSvg(doc, n.attrs.drawingId, { overlay: { aspect: img.aspect } }) : ''
      return `<figure ${sized}${media === 'screen' ? ` data-picture="${esc(n.attrs?.attachmentId)}"` : ''}><img src="${img.url}" alt="${esc(n.attrs?.alt ?? '')}"${img.size}>${ink}</figure>`
    }
    case 'audio': {
      const t = transcripts.get(`att:${n.attrs?.attachmentId}`)
      const url = media === 'screen' && n.attrs?.attachmentId ? await attachmentUrl(n.attrs.attachmentId) : null
      if (url) return `<div class="attachment">${esc(n.attrs?.name || 'Recording')}<audio src="${esc(url)}" controls preload="metadata"></audio></div>`
      return `<div class="attachment"${media === 'book' ? ' data-file=""' : ''}>🎙️ ${esc(n.attrs?.name || 'Recording')}${t ? `<blockquote>${esc(t)}</blockquote>` : ''}</div>`
    }
    case 'file': {
      const video = media === 'screen' && /^video\//.test(String(n.attrs?.mime ?? '')) ? await attachmentUrl(n.attrs?.attachmentId) : null
      if (video) return `<video src="${esc(video)}" controls playsinline preload="metadata" title="${esc(n.attrs?.name || 'Video')}"></video>`
      return `<div class="attachment"${media === 'book' ? ' data-file=""' : ''}>📎 ${esc(n.attrs?.name || 'File')}</div>`
    }
    case 'model3d': {
      const title = n.attrs?.title || '3D model'
      if (media === 'book' && n.attrs?.png) return `<figure><img data-picture="${esc(n.attrs.png)}" alt="${esc(title)}"></figure>`
      const img = n.attrs?.png ? await picture(n.attrs.png, media) : null
      return img ? `<figure class="image natural"><img src="${esc(img.url)}" alt="${esc(title)}"${img.size}></figure>` : `<div class="attachment">🧊 ${esc(title)}</div>`
    }
    case 'flashcards': {
      // (a quiz: the questions; its own Print makes the page with the answers)
      if (typeof n.attrs?.quiz === 'string') return quizHtml(String(n.attrs.title ?? ''), readQuestions(n.attrs.quiz), { lines: media === 'paper' })
      const cards = readCards(n.attrs?.cards)
      return `<div class="attachment">🃏 ${esc(n.attrs?.title || 'Flash cards')}<ul>${cards.map((c) => `<li>${esc(c.front)} – ${esc(c.back)}</li>`).join('')}</ul></div>`
    }
    case 'tracker':
      return `<div class="attachment">📈 ${esc(n.attrs?.name || 'Tracker')}</div>`
    case 'picture':
      // (still to be made: nothing for a book)
      return n.attrs?.asked && media !== 'book' ? `<p class="muted">🎨 Picture to make: ${esc(n.attrs.asked)}</p>` : ''
    case 'dueDate':
      return n.attrs?.date ? `<span class="due">${esc(longDate(String(n.attrs.date)))}</span>` : ''
    case 'noteLink': {
      // (as the note shows it: a locked note only by the title kept in the link)
      const to = getWorkspace().openNotes.find((x) => x.id === n.attrs?.noteId)
      const name = esc(n.attrs?.label || to?.title || n.attrs?.title || 'note')
      if (media === 'book') return `<a data-note="${esc(n.attrs?.noteId ?? '')}">${name}</a>`
      return media === 'screen' && n.attrs?.noteId ? `<button type="button" class="link" data-note="${esc(n.attrs.noteId)}">${name}</button>` : `<span class="link">↗ ${name}</span>`
    }
    default:
      return await inner()
  }
}

const STYLE = `
@page { margin: 18mm 16mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font: 12pt/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111; margin: 0; }
.meta { color: #777; font-size: 9pt; margin-bottom: 14pt; }
table { border-collapse: collapse; width: 100%; margin: 8pt 0; }
th, td { border: 1px solid #bbb; padding: 4pt 7pt; text-align: left; vertical-align: top; }
th { background: #f1f1f1; }
th p, td p { margin: 0; }
h1 { font-size: 20pt; margin: 0 0 6pt; } h2 { font-size: 16pt; margin: 14pt 0 4pt; } h3 { font-size: 13pt; margin: 12pt 0 4pt; }
p { margin: 0 0 6pt; }
ul, ol { margin: 0 0 6pt; padding-left: 18pt; }
ul.tasks { list-style: none; padding-left: 2pt; }
ul.tasks li { display: flex; gap: 6pt; }
ul.tasks li .box { font-size: 13pt; line-height: 1.2; }
ul.tasks li.done div { color: #888; text-decoration: line-through; }
ul.tasks li div p { margin: 0; }
blockquote { margin: 4pt 0 8pt; padding-left: 10pt; border-left: 3px solid #ddd; color: #444; }
.note-box { padding: 6pt 10pt; border-left: 3pt solid #1a66d6; border-radius: 4pt; background: #eef4fd; color: #111; }
.note-box.box-tip { border-color: #1f8a3b; background: #edf7ef; } .note-box.box-important { border-color: #8a3ccf; background: #f6effc; } .note-box.box-warning { border-color: #d66a00; background: #fdf2e8; }
.box-title { font-weight: 700; break-after: avoid; }
.note-box > :last-child { margin-bottom: 0; }
pre { background: #f5f5f5; padding: 8pt; border-radius: 4pt; white-space: pre-wrap; }
.formula { margin: 8pt 0; text-align: center; break-inside: avoid; overflow: hidden; }
figure.diagram { text-align: center; }
figure.diagram img { max-width: 100%; height: auto; }
.tok-keyword { color: #8b2fa8; } .tok-string, .tok-string2, .tok-inserted { color: #2c7a33; } .tok-comment, .tok-meta { color: #77736c; }
.tok-number, .tok-bool, .tok-atom, .tok-literal { color: #a34a00; } .tok-typeName, .tok-className, .tok-namespace, .tok-labelName { color: #8a6200; } .tok-propertyName, .tok-macroName, .tok-heading, .tok-link, .tok-url { color: #1a5cb8; } .tok-deleted, .tok-invalid { color: #c0271c; }
figure { margin: 6pt 0 10pt; break-inside: avoid; }
figure.drawing svg { width: 100%; height: auto; display: block; }
figure.drawing svg[shape-rendering] { max-width: 8cm; max-height: 12cm; }
figure.image { position: relative; max-width: 100%; }
figure.image img { width: 100%; display: block; border-radius: 4pt; }
/* resized: beside the next picture when both fit, as in the note */
figure.image:not(.natural) { display: inline-block; vertical-align: top; box-sizing: border-box; padding-right: 6pt; }
figure.image.natural { width: fit-content; }
figure.image.natural img { width: auto; max-width: 100%; }
.title { font-size: 20pt; font-weight: 700; margin: 0 0 8pt; }
figure.image .ink-overlay { position: absolute; inset: 0; width: 100%; height: 100%; }
.attachment { margin: 6pt 0; color: #333; }
.link { color: #8a6200; }
.muted { color: #888; }
a { color: #8a6200; }
`

export async function buildPrintHtml(editor: Editor, doc: Y.Doc, noteId: string): Promise<{ html: string; title: string }> {
  const meta = getNotes(workspaceDoc).get(noteId)
  const note = meta ? readNote(meta) : null
  const title = note?.title || 'Note'
  const content = editor.getJSON().content ?? []
  // the first line is the note's title: print it like one
  const first = content[0]?.type === 'paragraph' ? `<p class="title">${await render(content[0].content, doc)}</p>` : ''
  const body = first + (await render(first ? content.slice(1) : content, doc))
  const when = new Date(note?.updatedAt || Date.now()).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><style>${STYLE}</style></head><body><div class="meta">${esc(when)}</div>${body}</body></html>`
  return { html, title }
}

/** A note's first line and the rest: the first line is its title. (null: it starts with something else, a picture say.) */
export function splitTitle(content: JSONContent[]): { title: JSONContent[] | null; rest: JSONContent[] } {
  const start = content.findIndex((n) => n.type !== 'paragraph' || Boolean(n.content?.length))
  const first = content[start]
  if (!first) return { title: null, rest: [] }
  const words = (n: JSONContent): boolean => Boolean(n.text?.trim()) || n.type === 'noteLink' || Boolean(n.content?.some(words))
  if ((first.type === 'paragraph' || first.type === 'heading') && words(first)) return { title: first.content!, rest: content.slice(start + 1) }
  return { title: null, rest: content.slice(start) }
}

/** A note's content, read from its document (no editor needed). */
export const noteContent = (doc: Y.Doc) => (yXmlFragmentToProsemirrorJSON(getContent(doc)).content ?? []) as JSONContent[]

/** A note as a section of a longer page: its title and what follows, as HTML. */
export async function noteSection(doc: Y.Doc, fallbackTitle: string, media: Media): Promise<{ title: string; body: string }> {
  const { title, rest } = splitTitle(noteContent(doc))
  return { title: title ? await render(title, doc, media) : esc(fallbackTitle), body: await render(rest, doc, media) }
}

/** A slide to show: its HTML, what to say with it (HTML too, '' for nothing), and how it's laid out. */
export interface SlideHtml {
  html: string
  notes: string
  layout: 'title' | Exclude<SlideLayout, 'auto'>
}

/** A note as slides to present: its title, then its parts (lib/slides.ts), as HTML. */
export async function noteSlides(doc: Y.Doc, fallbackTitle: string): Promise<SlideHtml[]> {
  const show = (nodes: JSONContent[]) => render(nodes, doc, 'screen')
  const { title, rest } = splitTitle(noteContent(doc))
  const { intro, slides } = cutSlides(rest)
  const out: SlideHtml[] = [{ html: `<h1 class="present-title">${title ? await show(title) : esc(fallbackTitle)}</h1>${await show(intro.nodes)}`, notes: await show(intro.notes), layout: 'title' }]
  for (const s of slides) {
    let layout = layoutOf(s)
    const [head, body] = slideHead(s.nodes)
    let html = ''
    if (layout === 'beside') {
      const isPicture = (n: JSONContent) => PICTURES.includes(n.type ?? '')
      const pictures = await show(body.filter(isPicture))
      const words = await show(body.filter((n) => !isPicture(n)))
      const sides = isPicture(body[0] ?? {}) ? [pictures, words] : [words, pictures]
      // (no picture, or an empty drawing: there's nothing to put beside it)
      if (pictures && words) html = `${await show(head)}<div class="slide-sides">${sides.map((x) => `<div>${x}</div>`).join('')}</div>`
      else layout = 'plain'
    } else if (layout === 'columns') {
      const at = columnSplit(body)
      html = (await show(head)) + (at ? `<div class="slide-sides"><div>${await show(body.slice(0, at))}</div><div>${await show(body.slice(at))}</div></div>` : `<div class="slide-columns">${await show(body)}</div>`)
    }
    out.push({ html: html || (await show(s.nodes)), notes: await show(s.notes), layout })
  }
  return out
}

/** Notes read in order as one document to print: a title, then parts (headings) and notes. */
export function documentHtml(title: string, sections: { title: string; body?: string; depth: number }[]): string {
  const body = sections.map((s) => (s.body === undefined ? `<h1 class="part">${esc(s.title)}</h1>` : `<section><p class="title">${s.title}</p>${s.body}</section>`)).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><style>${STYLE}
.whole { font-size: 28pt; margin: 0 0 20pt; }
.part { font-size: 24pt; margin: 24pt 0 12pt; }
section { margin-bottom: 20pt; }
.part, .title, h1, h2, h3 { break-after: avoid; }</style></head><body><h1 class="whole">${esc(title)}</h1>${body}</body></html>`
}

/** A quiz by itself to print: the questions with room to answer, or the answers. */
export async function printQuiz(title: string, questions: QuizQuestion[], key: boolean) {
  const name = `${title || 'Quiz'}${key ? ' – answers' : ''}`
  const top = key ? '' : '<p>Name: ______________________________ &nbsp; Date: ________________</p>'
  await printHtml(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(name)}</title><style>${STYLE}\n.quiz > ol > li { margin-bottom: 10pt; break-inside: avoid; }</style></head><body>${top}${quizHtml(name, questions, { key, lines: !key })}</body></html>`, name)
}

interface PdfSharePlugin {
  share(options: { html: string; fileName: string }): Promise<{ completed: boolean }>
}
const PdfShare = registerPlugin<PdfSharePlugin>('PdfShare')

/** Print the note (web) or share it as a PDF (iOS app). */
export async function printNote(editor: Editor, doc: Y.Doc, noteId: string) {
  const { html, title } = await buildPrintHtml(editor, doc, noteId)
  await printHtml(html, title)
}

/** Print a page (web) or share it as a PDF (iOS app). */
export async function printHtml(html: string, title: string) {
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('PdfShare')) {
    await PdfShare.share({ html, fileName: title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'Note' })
    return
  }
  // web: print from a hidden frame holding just the note
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(frame)
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve()
    frame.srcdoc = html
  })
  const w = frame.contentWindow!
  w.focus()
  w.print()
  setTimeout(() => frame.remove(), 60_000)
}
