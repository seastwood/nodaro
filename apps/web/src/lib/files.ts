import * as Y from 'yjs'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { attachmentBlob } from './attachments'
import { attachTo, fillNewNote, placeFor } from './newItem'
import { isMarkdownFile } from './markdownFile'
import { setBookDetails } from '@nodaro/core'
import { bookLabel, isBookFile } from './bookFile'
import type { FromLibrary } from './bookDetails'
import { fileViewer, viewKind, type OpenFileOptions } from './fileViewer'

/**
 * Files of any kind: kept as attachments (synced and backed up like
 * pictures), shown as cards in notes, and openable – Quick Look in the iOS
 * app (PDF, Word, Excel, Pages, Numbers, Keynote, text…), the file viewer on the web.
 */

interface FilePreviewPlugin {
  open(options: { data: string; name: string }): Promise<void>
  share(options: { data: string; name: string }): Promise<void>
}
const FilePreview = registerPlugin<FilePreviewPlugin>('FilePreview')
/** the iOS app, where Quick Look shows files */
export const native = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('FilePreview')

export function formatSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

/** A video this app plays in the note (by its name when the type isn't known). */
export const isVideoFile = (name: string, mime: string) => mime.startsWith('video/') || ((!mime || mime === 'application/octet-stream') && /\.(mp4|m4v|mov|webm)$/i.test(name))

/** "PDF", "Word", "Spreadsheet"… from the name and type. */
export function fileKind(name: string, mime: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const book = bookLabel(name, mime)
  if (book) return book
  if (mime === 'application/pdf' || ext === 'pdf') return 'PDF'
  if (/docx?|odt|rtf|pages/.test(ext)) return 'Document'
  if (/xlsx?|ods|csv|numbers/.test(ext)) return 'Spreadsheet'
  if (/pptx?|odp|key/.test(ext)) return 'Presentation'
  if (/zip|rar|7z|tar|gz/.test(ext)) return 'Archive'
  if (mime.startsWith('image/')) return 'Picture'
  if (mime.startsWith('audio/')) return 'Audio'
  if (mime.startsWith('video/')) return 'Video'
  if (mime === 'text/html' || /^x?html?$/.test(ext)) return 'Web page'
  if (mime.startsWith('text/') || /txt|md|json|xml|log/.test(ext)) return 'Text'
  return ext ? ext.toUpperCase() : 'File'
}

async function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

async function blobOf(attachmentId: string): Promise<Blob> {
  const blob = await attachmentBlob(attachmentId)
  if (!blob) throw new Error('This file hasn’t been downloaded to this device yet – try again when online.')
  return blob
}

/**
 * How a file opens in a tab of its own. That tab is part of this app as the browser sees it, so a web page (or an
 * SVG, or XML) in it could read your notes and your key: those are null, and any text shows as plain text.
 */
export function tabType(mime: string): string | null {
  const m = mime.split(';')[0].trim().toLowerCase()
  if (/html|xml|script/.test(m)) return null
  if (m === 'application/json' || m.startsWith('text/')) return 'text/plain;charset=utf-8'
  return m === 'application/pdf' || /^(image|audio|video)\//.test(m) ? m : null
}

/**
 * Show the file: Quick Look in the iOS app; on the web the file viewer (components/FileViewer.tsx), or a download
 * when only another app can show it.
 */
export async function openFile(attachmentId: string, name: string, mime: string, o: OpenFileOptions = {}) {
  return showFile(await blobOf(attachmentId), name, mime, o, attachmentId)
}

/** The same for a file that's here already, in a note (`attachmentId`) or not. */
export async function showFile(blob: Blob, name: string, mime: string, { here, ...o }: OpenFileOptions = {}, attachmentId = '') {
  if (native() && !here) return FilePreview.open({ data: await base64(blob), name: name || 'File' })
  const type = mime || blob.type
  const kind = viewKind(name, type)
  if (!kind) return saveBlob(blob, name)
  fileViewer.set({ target: { blob, name: name || 'File', mime: type, kind, attachmentId, ...o } })
}

/** Show a file in a tab of its own (the browser's PDF reader can print it, say), or download it when that isn't safe or possible. */
export async function openInTab(blob: Blob, name: string, mime: string) {
  const type = tabType(mime)
  if (!type) return saveBlob(blob, name)
  const url = URL.createObjectURL(new File([blob], name || 'file', { type }))
  // pop-up blocked: download instead
  if (!window.open(url, '_blank')) await saveBlob(blob, name)
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Share / save the file: the share sheet in the iOS app, a download on the web. */
export async function shareFile(attachmentId: string, name: string) {
  return saveBlob(await blobOf(attachmentId), name)
}

/** Save any data as a file: the share sheet (Save to Files, AirDrop…) in the iOS app, a download on the web. */
export async function saveBlob(blob: Blob, name: string) {
  if (native()) return FilePreview.share({ data: await base64(blob), name: name || 'File' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name || 'file'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Add files straight into a folder: each becomes an item (a note holding the file). Returns the new ids. `read`: a book opens in the reader; `from`: what your Calibre library says of it (a book of any kind then, also a PDF). */
export async function addFilesToFolder(files: File[], folderId: string | null, read = files.length === 1, from?: FromLibrary): Promise<string[]> {
  const ids: string[] = []
  for (const f of files) {
    const place = placeFor(folderId)
    // a Markdown file opens as a note of its own
    if (isMarkdownFile(f.name, f.type)) {
      const { noteFromMarkdown } = await import('./markdownNotes')
      ids.push(await noteFromMarkdown(await f.text(), f.name, folderId))
      continue
    }
    // a book: a note to read it in
    if (isBookFile(f.name, f.type)) {
      const { importBook } = await import('./books')
      ids.push(await importBook(f, folderId, read, from))
      continue
    }
    const attachmentId = await attachTo(place, f, f.name)
    const mime = f.type || 'application/octet-stream'
    const title = new Y.XmlElement('paragraph')
    title.insert(0, [new Y.XmlText(f.name)])
    const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'file'
    const el = new Y.XmlElement(kind)
    el.setAttribute('attachmentId', attachmentId)
    if (kind === 'image') el.setAttribute('alt', f.name.replace(/\.[^.]+$/, ''))
    else el.setAttribute('name', f.name)
    if (kind === 'file') {
      el.setAttribute('mime', mime)
      el.setAttribute('size', f.size as unknown as string)
    }
    let book: Parameters<typeof setBookDetails>[2] | null = null
    if (from && kind === 'file') {
      const [{ detailsFor }, { bookKey }] = await Promise.all([import('./bookDetails'), import('./books')])
      book = await detailsFor(await bookKey(f), null, place, from, Date.now())
    }
    const id = await fillNewNote({ folderId, title: f.name, place, file: { name: f.name, mime, size: f.size } }, (content) => {
      content.insert(0, [title, el, new Y.XmlElement('paragraph')])
      if (book) setBookDetails(content.doc!, attachmentId, book)
    })
    ids.push(id)
  }
  return ids
}
