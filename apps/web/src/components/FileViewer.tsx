import { useEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, Layers, Quote as QuoteIcon, Share, X, ZoomIn, ZoomOut } from 'lucide-react'
import { bookKey } from '../lib/books'
import { pagePlace, type FileTarget } from '../lib/fileViewer'
import { native, openInTab, saveBlob, tabType } from '../lib/files'
import { makeCards } from '../lib/cardMaker'
import { decodeText, pageToShow } from '../lib/filePage'
import { useUnlocked } from '../lib/folderLock'
import { drawPage, openPdf, pdfWords, type PDFDocumentProxy } from '../lib/pdfView'
import { addQuote, copyQuote, quoteTarget } from '../lib/quoteInto'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'

/**
 * Full-screen file viewer
 * =======================
 *
 * A file in a note, shown in the app: a PDF's pages (with their text to select), a picture, a video, a
 * recording, a web page or plain text. A web page is shown cleaned and in a closed-off frame: it can't run
 * anything, load anything or see your notes. (The iOS app shows files with Quick Look instead, see lib/files.ts.)
 */

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
/** Longer text than this is cut off: a page with all of it would hang. */
const MAX_TEXT = 2_000_000

export function FileViewer({ target, onClose }: { target: FileTarget; onClose: () => void }) {
  const { blob, name, mime, kind, attachmentId, cardsIn, noteId, page } = target
  const body = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [where, setWhere] = useState('')
  const [selected, setSelected] = useState('')
  /** a PDF's words picked to quote, and where: the page, and the number printed on it */
  const [picked, setPicked] = useState<{ text: string; page: number; label: string } | null>(null)
  const ws = useWorkspace()
  const note = ws.allNotes.find((n) => n.id === noteId)
  // what a link to it names it by (worked out now: copying has to happen in the tap itself)
  const [key, setKey] = useState('')
  useEffect(() => {
    if (kind === 'pdf' && noteId) void bookKey(blob).then(setKey, () => undefined)
  }, [blob, kind, noteId])
  const zooms = kind === 'pdf' || kind === 'picture' || kind === 'text'
  const step = (by: 1 | -1) => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(z) + by))])

  // a folder locked (after a while in the background): the file may be from it, so it doesn't stay on screen
  const unlocked = useUnlocked()
  const before = useRef(unlocked)
  useEffect(() => {
    const locked = [...before.current].some((id) => !unlocked.has(id))
    before.current = unlocked
    if (locked) onClose()
  }, [unlocked, onClose])
  // the keys that scroll work straight away
  useEffect(() => body.current?.focus(), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (zooms && !e.ctrlKey && !e.metaKey && (e.key === '+' || e.key === '=')) step(1)
      else if (zooms && !e.ctrlKey && !e.metaKey && e.key === '-') step(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  useEffect(() => {
    if (!cardsIn && !noteId) return
    const onSelect = () => {
      const s = getSelection()
      const text = s && body.current?.contains(s.anchorNode) ? s.toString().trim() : ''
      setSelected(text)
      const start = text && s!.rangeCount ? s!.getRangeAt(0).startContainer : null
      const sheet = (start instanceof Element ? start : start?.parentElement)?.closest<HTMLElement>('.pdf-page')
      setPicked(sheet ? { text: pdfWords(text), page: Number(sheet.dataset.page), label: sheet.dataset.label! } : null)
    }
    document.addEventListener('selectionchange', onSelect)
    return () => document.removeEventListener('selectionchange', onSelect)
  }, [cardsIn, noteId])

  const cards = () => {
    onClose()
    makeCards({ noteId: cardsIn!, text: selected, src: { noteId: cardsIn!, file: attachmentId, label: name }, title: name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Flash cards' })
  }
  const title = name.replace(/\.[^.]+$/, '') || name
  const quoteOf = (p: NonNullable<typeof picked>, hidden = false) => ({
    text: p.text,
    noteId: noteId!,
    title: hidden ? '' : note?.title || title,
    label: hidden ? `Page ${p.label}` : `${title}, page ${p.label}`,
    passage: { book: key, cfi: pagePlace(p.page) },
  })
  const into = picked && key && noteId ? quoteTarget(noteId) : null
  const quote = () => {
    if (!addQuote(noteId!, 'file', (_own, hidden) => quoteOf(picked!, hidden), true, showToast)) return
    showToast(into!.name ? `Added to “${into!.name}”` : 'Added at the end of this file’s note')
    getSelection()?.removeAllRanges()
  }
  const copy = async () => {
    const ok = await copyQuote(quoteOf(picked!))
    showToast(ok ? 'Copied' : 'Couldn’t copy that')
  }
  const act = (fn: () => unknown) => () => void Promise.resolve().then(fn).catch((e: Error) => setError(e.message))

  return (
    <div className="file-viewer" role="dialog" aria-modal="true" aria-label={name}>
      <div className="file-viewer-bar">
        <button className="icon" onClick={onClose} aria-label="Close" title="Close (Esc)">
          <X size={22} />
        </button>
        <span className="viewer-title">{name}</span>
        {where && <span className="file-viewer-where">{where}</span>}
        {zooms && (
          <>
            <button className="icon" onClick={() => step(-1)} disabled={zoom === ZOOMS[0]} aria-label="Zoom out">
              <ZoomOut size={20} />
            </button>
            <button className="icon" onClick={() => step(1)} disabled={zoom === ZOOMS.at(-1)} aria-label="Zoom in">
              <ZoomIn size={20} />
            </button>
          </>
        )}
        {tabType(mime) && !native() && (
          <button className="icon" onClick={act(() => openInTab(blob, name, mime))} aria-label="Open in a new tab" title="Open in a new tab">
            <ExternalLink size={19} />
          </button>
        )}
        <button className="icon" onClick={act(() => saveBlob(blob, name))} aria-label="Share or save" title="Share or save">
          <Share size={19} />
        </button>
      </div>
      <div ref={body} className={`file-viewer-body ${kind}`} tabIndex={-1}>
        {error ? (
          <p className="file-viewer-error" role="alert">
            {error}
          </p>
        ) : kind === 'pdf' ? (
          <Pdf blob={blob} zoom={zoom} page={page} onWhere={setWhere} onError={setError} />
        ) : kind === 'page' || kind === 'text' ? (
          <Words blob={blob} page={kind === 'page'} name={name} zoom={zoom} onError={setError} />
        ) : (
          <Media blob={blob} kind={kind} name={name} mime={mime} zoom={zoom} onError={setError} />
        )}
      </div>
      {(into || (selected && cardsIn)) && (
        // (pressing these mustn't clear the selection first)
        <div className="file-viewer-picked" role="toolbar" aria-label="Selected text" onPointerDown={(e) => e.preventDefault()}>
          {into && (
            <>
              <button onClick={quote} title={`${into.name ? `Add it to “${into.name}”` : 'Add it to the note this file is in'}, with a link back to its page`}>
                <QuoteIcon size={16} /> <span>{into.name ? `Quote in “${into.name}”` : 'Quote in note'}</span>
              </button>
              <button onClick={() => void copy()} title={ws.lockedNoteIds.has(noteId!) ? 'Copy the words' : 'Copy it with a link back to its page, to paste in any note'}>
                <Copy size={16} /> Copy
              </button>
            </>
          )}
          {cardsIn && (
            <button onClick={cards} title="Make flash cards from the selected text">
              <Layers size={16} /> Flash cards
            </button>
          )}
        </div>
      )}
    </div>
  )
}

interface PartProps {
  blob: Blob
  onError: (message: string) => void
}

function Media({ blob, kind, name, mime, zoom, onError }: PartProps & { kind: 'picture' | 'video' | 'audio'; name: string; mime: string; zoom: number }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    // (an SVG only shows as a picture when its type says so)
    const u = URL.createObjectURL(/\.svg$/i.test(name) ? new Blob([blob], { type: 'image/svg+xml' }) : mime ? new Blob([blob], { type: mime }) : blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob, name, mime])
  const failed = () => onError('This browser can’t show this file. Save a copy and open it in another app.')
  if (!url) return null
  if (kind === 'video') return <video src={url} controls playsInline onError={failed} />
  if (kind === 'audio') return <audio src={url} controls onError={failed} />
  return <img src={url} alt={name} onError={failed} style={zoom === 1 ? undefined : { width: `${zoom * 100}%`, maxWidth: 'none', maxHeight: 'none' }} />
}

function Words({ blob, page, name, zoom, onError }: PartProps & { page: boolean; name: string; zoom: number }) {
  const [text, setText] = useState<string | null>(null)
  const latest = useRef(onError)
  latest.current = onError
  useEffect(() => {
    let live = true
    blob
      .arrayBuffer()
      .then((data) => live && setText(page ? pageToShow(decodeText(data)) : decodeText(data)))
      .catch(() => live && latest.current('This file couldn’t be read.'))
    return () => {
      live = false
    }
  }, [blob, page])
  if (text === null) return null
  // (sandbox: no scripts, and not part of this app; cleaned, with a policy that loads nothing from outside: lib/filePage.ts)
  if (page) return <iframe sandbox="" srcDoc={text} title={name} />
  return (
    <pre style={{ fontSize: `${zoom * 14}px` }}>
      {text.slice(0, MAX_TEXT)}
      {text.length > MAX_TEXT && '\n\n… The rest is left out here. Save a copy to see all of it.'}
    </pre>
  )
}

function Pdf({ blob, zoom, page = 1, onWhere, onError }: PartProps & { zoom: number; page?: number; onWhere: (s: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  /** which page you're on; zooming keeps you on it */
  const at = useRef({ page: 0, part: 0 })
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  /** the numbers printed on the pages (“iv”, “214”), when the PDF says them */
  const [labels, setLabels] = useState<string[] | null>(null)
  /** height ÷ width of the first page: the others are taken to be the same until they're drawn */
  const [ratio, setRatio] = useState(1.3)
  const [fit, setFit] = useState(0)
  const latest = useRef({ onWhere, onError })
  latest.current = { onWhere, onError }

  useEffect(() => {
    let live = true
    let close = () => {}
    void (async () => {
      const data = await blob.arrayBuffer()
      if (!live) return
      const opened = openPdf(data)
      close = opened.close
      const d = await opened.doc
      const v = (await d.getPage(1)).getViewport({ scale: 1 })
      const printed = await d.getPageLabels().catch(() => null)
      if (!live) return
      at.current.page = Math.min(page, d.numPages) - 1
      setLabels(printed)
      setRatio(v.height / v.width)
      setDoc(d)
    })().catch((e: Error) => live && latest.current.onError(e.message))
    return () => {
      live = false
      close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blob])

  // as wide as the window, up to a comfortable width
  useEffect(() => {
    const el = box.current!.parentElement!
    const size = () => setFit(Math.max(120, Math.min(900, el.clientWidth - 24)))
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const width = Math.round(fit * zoom)
  // opened at a page: it stays there while the pages over it get their real height, until you scroll
  const landing = useRef(page > 1)
  useEffect(() => {
    const el = box.current!.parentElement!
    if (!doc || !landing.current) return
    const ro = new ResizeObserver(() => {
      const to = box.current!.children[Math.min(page, doc.numPages) - 1] as HTMLElement | undefined
      if (landing.current && to) el.scrollTop = to.offsetTop
    })
    ro.observe(box.current!)
    const mine = () => {
      landing.current = false
      ro.disconnect()
    }
    const by = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const
    by.forEach((t) => window.addEventListener(t, mine, { passive: true }))
    return () => {
      ro.disconnect()
      by.forEach((t) => window.removeEventListener(t, mine))
    }
  }, [doc, page])
  useEffect(() => {
    const el = box.current!.parentElement!
    if (!doc) return
    const pages = () => box.current!.children as HTMLCollectionOf<HTMLElement>
    const back = pages()[at.current.page]
    if (back) el.scrollTop = back.offsetTop + at.current.part * back.offsetHeight
    const onScroll = () => {
      const all = pages()
      let lo = 0
      let hi = all.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (all[mid].offsetTop <= el.scrollTop + el.clientHeight / 3) lo = mid
        else hi = mid - 1
      }
      at.current = { page: lo, part: (el.scrollTop - all[lo].offsetTop) / all[lo].offsetHeight }
      latest.current.onWhere(`${lo + 1} of ${doc.numPages}`)
    }
    onScroll()
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [doc, width])

  return (
    <div ref={box} className="pdf-pages">
      {doc ? Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} label={labels?.[i] || String(i + 1)} width={width} ratio={ratio} />) : <p className="file-viewer-error">Opening…</p>}
    </div>
  )
}

/** One page: drawn when it comes near, and let go when it's far (a long PDF would fill the memory). */
function PdfPage({ doc, n, label, width, ratio }: { doc: PDFDocumentProxy; n: number; label: string; width: number; ratio: number }) {
  const el = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [own, setOwn] = useState<number | null>(null)
  useEffect(() => {
    const io = new IntersectionObserver((es) => setNear(es[es.length - 1].isIntersecting), { root: el.current!.closest('.file-viewer-body'), rootMargin: '100% 0px' })
    io.observe(el.current!)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (!near) return
    let live = true
    let stop = () => {}
    void doc
      .getPage(n)
      .then((page) => {
        if (!live) return
        const v = page.getViewport({ scale: 1 })
        setOwn(v.height / v.width)
        stop = drawPage(page, width, canvas.current!, text.current!)
      })
      .catch(() => undefined)
    return () => {
      live = false
      stop()
    }
  }, [doc, n, width, near])
  return (
    <div ref={el} className="pdf-page" data-page={n} data-label={label} style={{ width, height: Math.round(width * (own ?? ratio)) }} aria-label={`Page ${n}`}>
      {near && (
        <>
          <canvas ref={canvas} />
          <div ref={text} className="pdf-text" />
        </>
      )}
    </div>
  )
}
