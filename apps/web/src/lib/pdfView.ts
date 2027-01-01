/** PDFs shown in the app (pdf.js, loaded with the file viewer). */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type { PDFDocumentProxy }

/** Opens a PDF; `close` frees it, also while it's still opening. */
export function openPdf(data: ArrayBuffer): { doc: Promise<PDFDocumentProxy>; close: () => void } {
  const files = (folder: string) => new URL(`/pdf/${folder}/`, location.href).href
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    isEvalSupported: false,
    // for PDFs that don't bring their own: fetched only when one needs them (vite.config.ts puts them there)
    cMapUrl: files('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: files('standard_fonts'),
  })
  return {
    doc: task.promise.catch((e: Error) => {
      throw new Error(e.name === 'PasswordException' ? 'This PDF has a password. Save a copy and open it in another app.' : 'This PDF couldn’t be read.')
    }),
    close: () => void task.destroy(),
  }
}

/** Words selected in a PDF, as they read: its lines joined, and words split over two lines made whole. */
export const pdfWords = (s: string) =>
  s
    .replace(/(\p{Ll})[-\u00ad]\s*\n\s*(\p{Ll})/gu, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()

/** A canvas bigger than this fails on phones and tablets. */
const MAX_PIXELS = 16_000_000

/** Draws a page at a width, with its text over it to select. Returns what stops it. */
export function drawPage(page: PDFPageProxy, width: number, canvas: HTMLCanvasElement, text: HTMLElement): () => void {
  const scale = width / page.getViewport({ scale: 1 }).width
  const view = page.getViewport({ scale })
  const sharp = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (view.width * view.height)))
  canvas.width = Math.floor(view.width * sharp)
  canvas.height = Math.floor(view.height * sharp)
  const render = page.render({ canvasContext: canvas.getContext('2d')!, viewport: view, transform: [sharp, 0, 0, sharp, 0, 0] })
  text.replaceChildren()
  text.style.setProperty('--scale-factor', String(scale))
  const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: view })
  // (stopped halfway, both say so as an error)
  render.promise.catch(() => undefined)
  layer.render().catch(() => undefined)
  return () => {
    render.cancel()
    layer.cancel()
  }
}
