import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ImagePlus, X } from 'lucide-react'
import type { BookCover, FolderData } from '@nodaro/core'
import { bookPicture, keepBook, keepsBook, ownCover } from '../lib/epubExport'
import { showToast } from '../lib/toast'

export interface BookChoice {
  title: string
  author: string
  cover: BookCover | null
  own: Blob | null
}
const keyOf = (c: BookCover | null) => (!c ? '' : 'own' in c ? 'own' : 'picture' in c ? `p:${c.picture}` : `d:${c.note}/${c.drawing}`)

/** The pictures and drawings on the page the notes are read on (components/ReadThrough.tsx): one can be the cover. */
function picturesOn(page: HTMLElement | null): { cover: BookCover; html: string }[] {
  const out = new Map<string, { cover: BookCover; html: string }>()
  for (const f of page?.querySelectorAll<HTMLElement>('.rt-text figure[data-picture], .rt-text figure[data-drawing]') ?? []) {
    const note = f.closest<HTMLElement>('[data-section]')!.dataset.section!
    const cover: BookCover = f.dataset.picture ? { picture: f.dataset.picture, note } : { drawing: f.dataset.drawing!, note }
    if (!out.has(keyOf(cover))) out.set(keyOf(cover), { cover, html: (f.querySelector('img') ?? f.querySelector('svg'))?.outerHTML ?? '' })
  }
  return [...out.values()]
}

/** What goes on an EPUB's cover and title page, before it's made. Remembered for the next one. */
export function BookExport({ folder, page, loading, onMake, onClose }: { folder: FolderData; page: HTMLElement | null; loading: number; onMake: (b: BookChoice) => void; onClose: () => void }) {
  const [title, setTitle] = useState(folder.book?.title ?? folder.name)
  const [author, setAuthor] = useState(folder.book?.author ?? '')
  const [cover, setCover] = useState<BookCover | null>(folder.book?.cover ?? null)
  const [own, setOwn] = useState<Blob | null>(null)
  const [ownUrl, setOwnUrl] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  // (again as more notes come in)
  const [found, setFound] = useState<ReturnType<typeof picturesOn>>([])
  useEffect(() => setFound(picturesOn(page)), [page, loading])

  // one of your own, chosen on this device before
  useEffect(() => {
    let off = false
    void ownCover(folder.id)
      .catch(() => null)
      .then((b) => !off && b && setOwn((now) => now ?? b))
    return () => void (off = true)
  }, [folder.id])
  useEffect(() => {
    if (!own) return
    const url = URL.createObjectURL(own)
    setOwnUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [own])

  const pick = async (f: File | undefined) => {
    if (!f) return
    try {
      const p = await bookPicture(f, { jpeg: true })
      setOwn(new Blob([p.data as Uint8Array<ArrayBuffer>], { type: p.mime }))
      setCover({ own: true })
    } catch (e) {
      showToast((e as Error).message)
    }
  }
  // chosen before, and not here now (on another device, in a locked part): it stays chosen, and the export says it's left out
  const away = cover && !('own' in cover ? own : found.some((p) => keyOf(p.cover) === keyOf(cover)))
  const submit = async () => {
    const file = own ?? (cover && 'own' in cover ? await ownCover(folder.id).catch(() => null) : null)
    const book: BookChoice = { title: title.trim() || folder.name, author: author.trim(), cover, own: file }
    void keepBook(folder, book, file).catch(() => undefined)
    onMake(book)
  }
  const option = (c: BookCover | null, label: string, inside: React.ReactNode) => (
    <button key={keyOf(c)} type="button" role="radio" aria-checked={keyOf(cover) === keyOf(c)} aria-label={label} title={label} className={keyOf(cover) === keyOf(c) ? 'on' : ''} onClick={() => setCover(c)}>
      {inside}
    </button>
  )

  return createPortal(
    <div className="dialog-backdrop" onClick={onClose}>
      <form className="dialog book-export" role="dialog" aria-label="Export as an EPUB" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()} onSubmit={(e) => (e.preventDefault(), void submit())}>
        <header>
          <h2>Export as an EPUB</h2>
          <button type="button" className="icon" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        <p className="hint">A book for e-readers and reading apps. Each note is a chapter, each subfolder a part.{!keepsBook(folder.id) && ' This folder is encrypted, so what you fill in isn’t remembered.'}</p>
        <label>
          Title
          <input value={title} autoFocus placeholder={folder.name} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Author
          <input value={author} autoComplete="name" onChange={(e) => setAuthor(e.target.value)} />
        </label>
        <div className="accent-pick">
          <span>Cover</span>
          <div className="book-covers" role="radiogroup" aria-label="Cover">
            {option(null, 'No cover', 'None')}
            {own && ownUrl && option({ own: true }, 'Your own picture', <img src={ownUrl} alt="" />)}
            {/* (made by lib/printNote: everything from the note is escaped there) */}
            {away && option(cover, loading ? 'The cover chosen before, still loading' : 'The cover chosen before, not shown here', loading ? '…' : 'Not here')}
            {found.map((p) => option(p.cover, 'picture' in p.cover ? 'A picture from the notes' : 'A drawing from the notes', <span dangerouslySetInnerHTML={{ __html: p.html }} />))}
            <button type="button" className="book-cover-add" onClick={() => input.current?.click()} aria-label="Choose a picture from this device" title="Choose a picture from this device">
              <ImagePlus size={20} />
            </button>
          </div>
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => (void pick(e.target.files?.[0]), (e.target.value = ''))} />
        </div>
        <div className="row">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Export
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
