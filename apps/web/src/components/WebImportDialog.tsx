import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, Camera, ChefHat, ClipboardPaste, FileText, FileUp, Globe, Library, Loader2, Newspaper, Sparkles, PenLine, Plus, RotateCw, ScanLine, Signpost, SlidersHorizontal, Upload, X, type LucideIcon } from 'lucide-react'
import { addToNewspaper } from '../lib/readLater'
import { isFinished, submitJob, useJobs, watchingJob } from '../lib/jobs'
import { safeLocalGet, safeLocalSet, useStore } from '../lib/store'
import { calibreOn, loadCalibre } from '../lib/calibre'
import { CalibreTab } from './CalibreTab'
import { isSyncConfigured } from '../lib/settings'
import { addAttachment, flushUploads } from '../lib/attachments'
import { trashNotes } from '../lib/noteActions'
import { BOOK_KINDS, IMPORT_KINDS, importFiles, importSummary } from '../lib/importFiles'
import { preferServerOcr, recognizeImageOnDevice, recognizePageOnDevice, useDeviceOcr } from '../lib/deviceOcr'
import { scanDocument, scannerAvailable } from '../lib/scanner'
import { rotateImage, uprightPhoto } from '../lib/rotate'
import { noteFromMarkdown } from '../lib/markdownNotes'
import { encryptedFolder } from '../lib/newItem'
import { PASTE_KINDS, choicesFor, detectPaste, linksIn, pasteToMarkdown, titleFor, type PasteKind } from '../lib/pasteDetect'

export type ImportTab = 'auto' | 'web' | 'photos' | 'files' | 'calibre'
export type PhotoKind = 'auto' | 'general' | 'recipe' | 'handwriting' | 'printed' | 'directions'

/** What photos of pages can be, and what each becomes. */
const PHOTO_KINDS: { kind: PhotoKind; icon: LucideIcon; label: string; examples: string; becomes: string }[] = [
  {
    kind: 'auto',
    icon: Sparkles,
    label: 'Auto',
    examples: 'Works out what they are',
    becomes: 'Reads the photos and works out whether they’re a recipe, handwriting, a printed page or directions – then sets them out that way (or as a general note, if they’re none of those). If it guesses wrong, you can make it again as the right kind.',
  },
  {
    kind: 'general',
    icon: FileText,
    label: 'General note',
    examples: 'Just the text, as it is',
    becomes: 'Whatever’s on the pages – printed or handwritten – as a plain note: the text in order, with headings and lists where the pages have them. Nothing set out as a recipe or steps.',
  },
  {
    kind: 'recipe',
    icon: ChefHat,
    label: 'Recipe',
    examples: 'A meal-kit card, a cookbook page',
    becomes: 'Set out like a recipe from a website: servings and times, the ingredients to tick off, the steps numbered – and cook mode. The first photo is the recipe’s picture.',
  },
  {
    kind: 'handwriting',
    icon: PenLine,
    label: 'Handwriting',
    examples: 'Notes, a notebook, a letter',
    becomes: 'Your writing read and laid out – headings, lists and checkboxes where you wrote them.',
  },
  {
    kind: 'printed',
    icon: BookOpen,
    label: 'Printed page',
    examples: 'A book, a magazine, a manual',
    becomes: 'The text as printed, its lines joined back into paragraphs – page numbers and running headers left out.',
  },
  {
    kind: 'directions',
    icon: Signpost,
    label: 'Directions',
    examples: 'A trail guide, a route, instructions',
    becomes: 'The directions as numbered steps, in order across the pages – every distance, landmark and warning kept.',
  },
]

const TABS: { tab: ImportTab; icon: LucideIcon; label: string; title: string }[] = [
  { tab: 'auto', icon: Sparkles, label: 'Auto', title: 'Paste or drop anything: text, links, a table, files or photos' },
  { tab: 'web', icon: Globe, label: 'Web', title: 'A web page, a whole guide, or a PDF' },
  { tab: 'photos', icon: Camera, label: 'Photos', title: 'Photos of pages: a recipe, handwriting, a printed page, directions' },
  { tab: 'files', icon: FileUp, label: 'Files', title: 'Documents: Word, Excel, PowerPoint, Pages, PDF, Markdown…' },
  // (once it's connected in Settings)
  { tab: 'calibre', icon: Library, label: 'Calibre', title: 'Books from your Calibre library' },
]

/** Web pages, PDFs to split and photos of pages are read by the server, which would keep them readable. */
const NOT_HERE = 'This folder is encrypted, and importing web pages, PDFs and photos of pages needs your server to read them. Import into another folder instead.'

/**
 * Import anything (the first tab, Auto): pasted text, links or a table, or files and photos dropped or chosen,
 * each worked out and made what it is – or chosen by hand. Or a web page: a guide, manual or article becomes a note – its text,
 * headings, lists, tables, code, links and every picture – or, with "the
 * rest of the guide", one note per page in a folder of its own. A PDF is
 * one note too, unless it's asked to be split at its chapters. The server
 * does the work (as a job), so it carries on if this is closed.
 *
 * Or photos of pages (the second tab), as what they are: a recipe, handwriting,
 * a printed page, directions – each set out its own way.
 */
export function WebImportDialog({
  folderId,
  onClose,
  onOpen,
  initialUrl = '',
  startOn,
}: {
  folderId: string | null
  onClose: () => void
  onOpen: (noteId: string) => void
  initialUrl?: string
  /** open on this tab (and, for photos, this kind) instead of the one used last */
  startOn?: { tab: ImportTab; kind?: PhotoKind }
}) {
  // the tab and the kind of photos: as last time, unless asked for
  // (a new key: Auto is where everyone starts now, whichever tab was used before it existed)
  const [picked, setTabState] = useState<ImportTab>(() => startOn?.tab ?? (initialUrl ? 'web' : safeLocalGet<ImportTab>('nodaro.importTab2', 'auto')))
  const setTab = (t: ImportTab) => (setTabState(t), safeLocalSet('nodaro.importTab2', t))
  const server = isSyncConfigured()
  const calibre = useStore(calibreOn, (s) => s.on) && server
  useEffect(() => {
    if (server) void loadCalibre().catch(() => {})
  }, [server])
  const tab = picked === 'calibre' && !calibre ? 'auto' : picked
  const isPrivate = encryptedFolder(folderId) !== null
  /** nothing is sent to the server for an encrypted folder (asked afresh: it may have been encrypted since) */
  const refused = () => {
    const no = encryptedFolder(folderId) !== null
    if (no) setError(NOT_HERE)
    return no
  }
  /** several links imported at once: how many were started (they carry on in Jobs) */
  const [started, setStarted] = useState(0)
  const [kind, setKindState] = useState<PhotoKind>(() => startOn?.kind ?? safeLocalGet<PhotoKind>('nodaro.importPhotoKind', 'auto'))
  const setKind = (k: PhotoKind) => (setKindState(k), safeLocalSet('nodaro.importPhotoKind', k))
  const kindInfo = PHOTO_KINDS.find((k) => k.kind === kind) ?? PHOTO_KINDS[0]
  const [url, setUrl] = useState(initialUrl)
  const [follow, setFollow] = useState(false)
  const [maxPages, setMaxPages] = useState(50)
  /** a PDF: a note per chapter (in a folder) instead of one note */
  const [splitPdf, setSplitPdf] = useState(false)
  // remembered from last time: tidy with AI, and a recipe page's article under its card
  const [tidy, setTidyState] = useState(() => safeLocalGet<boolean>('nodaro.importTidy', false))
  const setTidy = (v: boolean) => (setTidyState(v), safeLocalSet('nodaro.importTidy', v))
  const [recipeArticle, setRecipeArticleState] = useState(() => safeLocalGet<boolean>('nodaro.importRecipeArticle', true))
  const setRecipeArticle = (v: boolean) => (setRecipeArticleState(v), safeLocalSet('nodaro.importRecipeArticle', v))
  const [jobId, setJobId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const job = useJobs((s) => s.jobs.find((j) => j.id === jobId))

  // while it's on screen, no "finished" toast for it
  useEffect(() => {
    if (!jobId) return
    watchingJob(jobId, true)
    return () => watchingJob(jobId, false)
  }, [jobId])

  /** a PDF manual from this device: uploaded, then split into notes like a guide */
  const startPdf = async (file: File) => {
    setError(null)
    if (refused()) return
    try {
      const attachmentId = await addAttachment(file, file.name)
      await flushUploads()
      const j = await submitJob({ kind: 'web-import', title: file.name, input: { pdfAttachmentId: attachmentId, folderId, splitPdf } })
      setJobId(j.id)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const pdfInput = useRef<HTMLInputElement>(null)

  // a recipe on paper (a meal-kit card's front and back, cookbook pages): photos of it, in page order
  // each photo as it'll be sent: turned the right way up (automatically where this device can read it,
  // or with its ↻ button), and what was read in it that way round
  const MAX_PHOTOS = kind === 'recipe' ? 12 : 30
  type Photo = { key: number; name: string; blob: Blob; url: string; text?: string; turning?: boolean }
  const [photos, setPhotos] = useState<Photo[]>([])
  const nextKey = useRef(0)
  const photoInput = useRef<HTMLInputElement>(null)
  const update = (key: number, patch: Partial<Photo>) => setPhotos((all) => all.map((p) => (p.key === key ? { ...p, ...patch } : p)))
  const addPhotos = (files: File[]) => {
    const added: Photo[] = files
      .filter((f) => f.type.startsWith('image/'))
      .map((f) => ({ key: nextKey.current++, name: f.name, blob: f, url: URL.createObjectURL(f), turning: true }))
    setPhotos((p) => [...p, ...added].slice(0, MAX_PHOTOS))
    // the right way up: read every way round on this device (where it can), the best kept
    for (const p of added)
      void uprightPhoto(p.blob)
        .then((up) => update(p.key, up ? { blob: up.blob, url: up.quarters ? URL.createObjectURL(up.blob) : p.url, text: up.text, turning: false } : { turning: false }))
        .catch(() => update(p.key, { turning: false }))
  }
  const turn = async (p: Photo) => {
    update(p.key, { turning: true })
    try {
      const blob = await rotateImage(p.blob, 1)
      update(p.key, { blob, url: URL.createObjectURL(blob), text: undefined, turning: false })
    } catch {
      update(p.key, { turning: false })
    }
  }
  // the previews let go when the dialog closes
  const previews = useRef<string[]>([])
  previews.current = photos.map((p) => p.url)
  useEffect(() => () => previews.current.forEach((u) => URL.revokeObjectURL(u)), [])
  const [reading, setReading] = useState(false)
  /** the photos as sent (uploaded, with what the phone read): to make again as another kind */
  const [sent, setSent] = useState<{ attachmentId: string; text?: string }[]>([])
  const submitPhotos = async (pages: { attachmentId: string; text?: string }[], as: PhotoKind) => {
    const label = PHOTO_KINDS.find((k) => k.kind === as)?.label ?? 'Note'
    const j =
      as === 'recipe'
        ? await submitJob({ kind: 'recipe-photos', title: 'Recipe from photos', input: { photos: pages, folderId } })
        : await submitJob({ kind: 'photo-pages', title: as === 'auto' ? 'Note from photos' : `${label} from photos`, input: { photos: pages, kind: as, folderId } })
    setJobId(j.id)
  }
  /** a wrong guess: that note to Recently Deleted, the photos made again as `as` */
  const redoAs = async (as: PhotoKind) => {
    setError(null)
    if (refused()) return
    try {
      if (result?.noteId) trashNotes([result.noteId])
      // (with what the server read in them, when it did)
      await submitPhotos(result?.read?.length === sent.length ? result.read : sent, as)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const startPhotos = async () => {
    setError(null)
    if (refused()) return
    setReading(true)
    try {
      const pages: { attachmentId: string; text?: string }[] = []
      for (const p of photos) {
        // (turned: a new picture, named for its kind)
        const name = p.blob instanceof File ? p.name : p.name.replace(/\.\w+$/, '') + (p.blob.type === 'image/png' ? '.png' : '.jpg')
        const attachmentId = await addAttachment(p.blob, name)
        // read on this device where it can (Apple's text recognition: quick, and very good at print) – already, when it was turned upright
        // (handwriting, when your server's readers are set to go first: read there)
        const device = useDeviceOcr() && !(kind === 'handwriting' && preferServerOcr())
        // (print: down each column, so a card's steps don't run into each other; handwriting: line by line, as when it was straightened)
        const text = !device ? '' : kind === 'handwriting' ? (p.text ?? (await recognizeImageOnDevice(p.blob).catch(() => ''))) : await recognizePageOnDevice(p.blob).catch(() => p.text ?? '')
        pages.push({ attachmentId, ...(text.trim() ? { text } : {}) })
      }
      await flushUploads()
      setSent(pages)
      await submitPhotos(pages, kind)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setReading(false)
    }
  }

  const start = async (given?: string) => {
    setError(null)
    if (refused()) return
    let u = (given ?? url).trim()
    if (!u) return
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`
    try {
      new URL(u)
    } catch {
      return setError('That doesn’t look like a web address.')
    }
    try {
      const j = await submitJob({ kind: 'web-import', title: u.replace(/^https?:\/\//, '').slice(0, 120), input: { url: u, follow, maxPages: follow ? maxPages : 1, folderId, splitPdf, tidy, recipeArticle } })
      setJobId(j.id)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** read in the next newspaper, instead of a note */
  const [forPaper, setForPaper] = useState<'sending' | { said: string } | null>(null)
  const toNewspaper = async () => {
    setError(null)
    setForPaper('sending')
    try {
      setForPaper({ said: await addToNewspaper(url) })
    } catch (e) {
      setForPaper(null)
      setError((e as Error).message)
    }
  }

  /** links pasted in Auto: one is imported here (its progress shown), several each as a job of their own */
  const startLinks = async (urls: string[]) => {
    if (urls.length === 1) {
      setUrl(urls[0])
      return start(urls[0])
    }
    setError(null)
    if (refused()) return
    try {
      for (const u of urls) await submitJob({ kind: 'web-import', title: u.replace(/^https?:\/\//, '').slice(0, 120), input: { url: u, follow: false, maxPages: 1, folderId, splitPdf: false, tidy, recipeArticle } })
      setStarted(urls.length)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** which pages "the guide" means: those under this address */
  const scope = (() => {
    try {
      const u = new URL(/^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`)
      const dir = u.pathname.endsWith('/') ? u.pathname : u.pathname.replace(/[^/]*$/, '')
      return url.trim() ? `${u.host}${dir}` : ''
    } catch {
      return ''
    }
  })()
  const result =
    job?.status === 'done'
      ? (job.result as { noteId?: string; pages?: number; pictures?: number; notes?: string[]; title?: string; left?: string[]; unsure?: number; asRead?: boolean; kind?: PhotoKind; guessed?: boolean; read?: { attachmentId: string; text?: string }[] } | null)
      : null
  const fromPhotos = job?.kind === 'recipe-photos' || job?.kind === 'photo-pages'
  const busy = Boolean(job && !isFinished(job))

  return createPortal(
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog web-import-dialog"
        role="dialog"
        aria-label="Import"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          if (!jobId && !forPaper && tab === 'web') void start()
        }}
      >
        <header className="import-head">
          <h2>
            <Upload size={18} /> Import
          </h2>
          <button type="button" className="icon" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        {forPaper && forPaper !== 'sending' ? (
          <>
            <p role="status">✅ Added to your newspaper. {forPaper.said}</p>
            <div className="row">
              <button type="button" className="primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : started ? (
          <>
            <p>
              ✅ Importing {started} web pages. Each becomes a note; they carry on in Jobs, and you’ll be told when they’re done.
            </p>
            <div className="row">
              <button type="button" className="primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : !jobId ? (
          <>
            <div className={`import-tabs${TABS.length - (calibre ? 0 : 1) >= 5 ? ' many' : ''}`} role="tablist" aria-label="What to import">
              {TABS.filter((t) => t.tab !== 'calibre' || calibre).map(({ tab: t, icon: Icon, label, title }) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} title={title} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                  <Icon size={15} aria-hidden /> {label}
                </button>
              ))}
            </div>
            {tab === 'auto' ? (
              <AutoTab
                folderId={folderId}
                server={server}
                isPrivate={isPrivate}
                onClose={onClose}
                onOpen={onOpen}
                onLinks={(urls) => void startLinks(urls)}
                onPhotos={(files) => {
                  setTab('photos')
                  addPhotos(files)
                }}
                error={error}
              />
            ) : tab === 'files' ? (
              <DocumentsTab folderId={folderId} isPrivate={isPrivate} onClose={onClose} onOpen={onOpen} />
            ) : tab === 'calibre' ? (
              <CalibreTab folderId={folderId} onClose={onClose} onOpen={onOpen} />
            ) : !server || isPrivate ? (
              <>
                {isPrivate ? (
                  <p className="hint">
                    This folder is encrypted, and {tab === 'web' ? 'importing web pages and PDFs' : 'reading photos of pages'} needs your server to read them. Import into another
                    folder instead. Here, Auto makes notes from pasted text and Markdown, and Files keeps pictures and documents as encrypted files.
                  </p>
                ) : (
                  <p className="hint">
                    {tab === 'web' ? 'Importing web pages and PDFs' : 'Reading photos of pages'} is done by your Nodaro server: connect one in Settings › Sync. Without one,
                    Auto still makes notes from pasted text, Markdown and tables, and Files reads Markdown and backups.
                  </p>
                )}
                <div className="row">
                  <button type="button" onClick={() => setTab('auto')}>
                    Use Auto
                  </button>
                  <button type="button" className="primary" onClick={onClose}>
                    Close
                  </button>
                </div>
              </>
            ) : tab === 'web' ? (
            <>
            <label>
              Link to the page
              <input
                type="url"
                inputMode="url"
                name="page-url"
                // not "Address": Safari would offer to fill in a street address
                autoComplete="url"
                autoFocus
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                placeholder="https://docs.example.com/guide/"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
            <p className="hint">
              A guide, manual or article becomes a note as it was on the page: headings, lists, tables, code, links and every picture (kept, even if the site
              changes). Menus, banners and footers are left out, and “Check for updates” in its menu brings it up to date later.
            </p>
            {error && <p className="error-text">{error}</p>}
            <div className="import-alt">
              <button type="button" onClick={() => pdfInput.current?.click()}>
                <FileText size={15} /> Choose a PDF instead
              </button>
              <button type="button" disabled={!url.trim() || forPaper === 'sending'} title="Read it in your next newspaper, without making a note of it" onClick={() => void toNewspaper()}>
                {forPaper === 'sending' ? <Loader2 size={15} className="spin" /> : <Newspaper size={15} />} Add to my newspaper
              </button>
              <input
                ref={pdfInput}
                type="file"
                accept="application/pdf,.pdf"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void startPdf(f)
                }}
              />
            </div>
            <details className="import-options" open={follow || splitPdf || tidy || !recipeArticle}>
              <summary>
                <SlidersHorizontal size={15} aria-hidden /> Options
                <span className="import-options-sum">
                  {[follow && 'every page', splitPdf && 'PDF by chapter', tidy && 'tidy with AI', !recipeArticle && 'recipe only'].filter(Boolean).join(' · ')}
                </span>
              </summary>
              <label className="check">
                <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Import every page of this guide
              </label>
              {follow && (
                <p className="hint">
                  Each page becomes its own note, in a new folder
                  {scope ? (
                    <>
                      {' '}
                      (only pages under <code>{scope}</code>)
                    </>
                  ) : null}
                  . Up to{' '}
                  <input className="pages-input" type="number" min={1} max={300} value={maxPages} onChange={(e) => setMaxPages(Math.max(1, Math.min(300, Number(e.target.value) || 1)))} /> pages.
                </p>
              )}
              <label className="check">
                <input type="checkbox" checked={splitPdf} onChange={(e) => setSplitPdf(e.target.checked)} /> Split a PDF into a note per chapter
              </label>
              <label className="check">
                <input type="checkbox" checked={tidy} onChange={(e) => setTidy(e.target.checked)} /> Tidy with AI
              </label>
              {tidy && <p className="hint">Takes out share buttons, ratings, ads and “you’ll also love” lists. It never rewrites or removes steps, ingredients or amounts.</p>}
              <label className="check">
                <input type="checkbox" checked={recipeArticle} onChange={(e) => setRecipeArticle(e.target.checked)} /> Recipes: keep the rest of the page below the recipe
              </label>
            </details>
            <div className="row">
              <button type="button" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={!url.trim() || forPaper === 'sending'}>
                Import
              </button>
            </div>
            </>
            ) : (
            <>
            <div className="photo-kinds" role="radiogroup" aria-label="What’s in the photos?">
              {PHOTO_KINDS.map(({ kind: k, icon: Icon, label, examples }) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  className={`photo-kind${kind === k ? ' on' : ''}`}
                  onClick={() => setKind(k)}
                >
                  <Icon size={20} aria-hidden />
                  <strong>{label}</strong>
                  <span>{examples}</span>
                </button>
              ))}
            </div>
            <p className="hint">{kindInfo.becomes}</p>
            <input
              ref={photoInput}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                addPhotos(Array.from(e.target.files ?? []))
                e.target.value = ''
              }}
            />
            {photos.length === 0 ? (
              <div className="photo-pick">
                <button type="button" onClick={() => photoInput.current?.click()}>
                  <Camera size={16} /> Choose photos
                </button>
                {scannerAvailable() && (
                  <button type="button" onClick={() => void scanDocument().then(addPhotos).catch(() => {})}>
                    <ScanLine size={16} /> Scan pages
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="photo-pages">
                  {photos.map((p, i) => (
                    <figure key={p.key}>
                      <img src={p.url} alt={`Page ${i + 1}`} />
                      <figcaption>{p.turning ? 'Straightening…' : `Page ${i + 1}`}</figcaption>
                      <button type="button" className="icon photo-remove" aria-label={`Remove page ${i + 1}`} onClick={() => setPhotos((all) => all.filter((x) => x.key !== p.key))}>
                        <X size={14} />
                      </button>
                      <button type="button" className="icon photo-turn" aria-label={`Turn page ${i + 1} a quarter`} title="Turn it the right way up" disabled={p.turning} onClick={() => void turn(p)}>
                        {p.turning ? <Loader2 size={14} className="spin" /> : <RotateCw size={14} />}
                      </button>
                    </figure>
                  ))}
                  {photos.length < MAX_PHOTOS && (
                    <button type="button" className="photo-add" onClick={() => photoInput.current?.click()} aria-label="Add more photos">
                      <Plus size={22} />
                    </button>
                  )}
                </div>
                <p className="hint">
                  In page order, the right way up (↻ turns one). Nothing is made up: the words are kept as they were read
                  {kind === 'recipe' ? ', and an amount the AI isn’t sure of is marked to check' : ' – if the AI’s layout changes them, the text is kept as read'}. The photos are kept in the note.
                </p>
              </>
            )}
            {error && <p className="error-text">{error}</p>}
            <div className="row">
              <button type="button" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="primary" disabled={!photos.length || reading || photos.some((p) => p.turning)} onClick={() => void startPhotos()}>
                {reading ? <Loader2 size={15} className="spin" /> : <kindInfo.icon size={15} />} {kind === 'recipe' ? 'Make the recipe' : 'Make the note'}
              </button>
            </div>
            </>
            )}
          </>
        ) : (
          <>
            {busy && (
              <p className="hint">
                <Loader2 size={14} className="spin" /> {job?.progress ?? 'Waiting its turn in Jobs…'}
              </p>
            )}
            {busy && <p className="hint">You can close this – it carries on in Jobs, and you’ll be told when it’s done.</p>}
            {job?.status === 'failed' && <p className="error-text">{job.error ?? 'Couldn’t import it.'}</p>}
            {result && fromPhotos && (
              <>
                <p>
                  ✅ {result.title ?? (job?.kind === 'recipe-photos' || result.kind === 'recipe' ? 'The recipe' : 'The note')} – {job?.kind === 'recipe-photos' || result.kind === 'recipe' ? 'set out' : 'made'} from {photos.length || 'the'} photo
                  {photos.length === 1 ? '' : 's'}.
                </p>
                {result.guessed && result.kind && (
                  <div className="photo-guess">
                    <p className="hint">
                      Read as: <strong>{PHOTO_KINDS.find((k) => k.kind === result.kind)?.label ?? result.kind}</strong>. Not right? Make it as:
                    </p>
                    <div className="photo-guess-kinds">
                      {PHOTO_KINDS.filter((k) => k.kind !== 'auto' && k.kind !== result.kind).map(({ kind: k, icon: Icon, label }) => (
                        <button key={k} type="button" onClick={() => void redoAs(k)}>
                          <Icon size={14} /> {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {error && <p className="error-text">{error}</p>}
                {result.asRead && <p className="hint">Kept as it was read: the AI’s layout changed some of the words, so it wasn’t used.</p>}
                {!!result.unsure && (
                  <p className="hint">
                    {result.unsure} amount{result.unsure === 1 ? '' : 's'} weren’t found in what was read: they’re underlined with dots – check them against the photos.
                  </p>
                )}
                {!!result.left?.length && (
                  <ul className="hint web-import-notes">
                    <li>Left out – not found in what was read:</li>
                    {result.left.slice(0, 8).map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {result && !fromPhotos && (
              <>
                <p>
                  ✅ Imported {result.pages ?? 1} page{result.pages === 1 ? '' : 's'}
                  {result.pictures ? ` with ${result.pictures} picture${result.pictures === 1 ? '' : 's'}` : ''}.
                </p>
                {!!result.notes?.length && (
                  <ul className="hint web-import-notes">
                    {result.notes.slice(0, 8).map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <div className="row">
              {job?.status === 'failed' && (
                <button type="button" onClick={() => setJobId(null)}>
                  Try again
                </button>
              )}
              <button type="button" className={result ? undefined : 'primary'} onClick={onClose}>
                {busy ? 'Close' : 'Done'}
              </button>
              {result?.noteId && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    onOpen(result.noteId!)
                    onClose()
                  }}
                >
                  Open
                </button>
              )}
            </div>
          </>
        )}
      </form>
    </div>,
    document.body,
  )
}

/**
 * Import anything: paste text, links or a table (or press Paste), or drop or choose files and photos. What it is
 * is worked out – web links, a table, Markdown, formatted text, plain text – and can be changed before importing.
 * Text becomes a note right here (no server needed); links, photos and documents go to the server.
 */
function AutoTab({
  folderId,
  server: hasServer,
  isPrivate,
  onClose,
  onOpen,
  onLinks,
  onPhotos,
  error,
}: {
  folderId: string | null
  server: boolean
  /** into an encrypted folder: nothing is sent to the server to be read */
  isPrivate: boolean
  onClose: () => void
  onOpen: (noteId: string) => void
  onLinks: (urls: string[]) => void
  onPhotos: (files: File[]) => void
  error: string | null
}) {
  /** the server may read what's imported */
  const server = hasServer && !isPrivate
  const [text, setText] = useState('')
  /** the formatting that came with pasted text (from a web page or a document), while the text is as pasted */
  const [html, setHtml] = useState('')
  const [chosen, setChosen] = useState<PasteKind | null>(null)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)

  const has = text.trim().length > 0
  const detected = has ? detectPaste(text, html) : null
  const choices = detected ? choicesFor(text, html, detected) : []
  const kind = chosen && choices.includes(chosen) ? chosen : detected
  const links = kind === 'links' ? linksIn(text.trim()) : []

  const setPasted = (t: string, h = '') => {
    setText(t)
    setHtml(h)
    setChosen(null)
    setMessage(null)
  }

  const files = async (all: File[]) => {
    if (!all.length) return
    setMessage(null)
    // photos of pages are read on the server (as a recipe, handwriting…); without one, or in an encrypted folder, they're kept as pictures
    const photos = server ? all.filter((f) => f.type.startsWith('image/')) : []
    const docs = all.filter((f) => !photos.includes(f))
    if (docs.length) {
      setBusy(true)
      const r = await importFiles(docs, folderId)
      setBusy(false)
      if (!photos.length && r.noteIds.length === 1 && !r.updated && !r.skipped.length && !r.sealed.length && !r.errors.length) {
        onOpen(r.noteIds[0])
        onClose()
        return
      }
      if (!photos.length) return setMessage(importSummary(r))
    }
    if (photos.length) onPhotos(photos)
  }

  /** the Paste button: what's on the clipboard – pictures, formatted text, or text */
  const pasteClipboard = async () => {
    setMessage(null)
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read()
        const pics: File[] = []
        let t = ''
        let h = ''
        for (const item of items) {
          const pic = item.types.find((ty) => ty.startsWith('image/'))
          if (pic) pics.push(new File([await item.getType(pic)], `Pasted picture.${pic.split('/')[1] || 'png'}`, { type: pic }))
          if (!t && item.types.includes('text/plain')) t = await (await item.getType('text/plain')).text()
          if (!h && item.types.includes('text/html')) h = await (await item.getType('text/html')).text()
        }
        if (pics.length && !t.trim()) return void files(pics)
        if (t.trim()) return setPasted(t, h)
      }
      const t = await navigator.clipboard.readText()
      if (t.trim()) setPasted(t)
      else setMessage('The clipboard is empty.')
    } catch {
      setMessage('This browser didn’t allow reading the clipboard: tap in the box and paste there instead.')
    }
  }

  const go = async () => {
    if (!kind || busy) return
    if (kind === 'links') return onLinks(links)
    setBusy(true)
    setMessage(null)
    try {
      const name = (title.trim() || titleFor(text, kind)).replace(/[\\/]/g, '-')
      const id = await noteFromMarkdown(pasteToMarkdown(text, html, kind), `${name}.md`, folderId)
      onOpen(id)
      onClose()
    } catch (e) {
      setMessage(`Couldn’t make the note: ${(e as Error).message}`)
      setBusy(false)
    }
  }

  return (
    <>
      <div
        className={`import-drop${dragging ? ' dragging' : ''}${has ? ' has-text' : ''}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return
          e.preventDefault()
          setDragging(false)
          void files(Array.from(e.dataTransfer.files))
        }}
      >
        <textarea
          aria-label="Paste text, links or a table"
          placeholder={'Paste anything here: text, a link or a list of links, Markdown, a table from a spreadsheet…\n\nOr drop files and photos.'}
          value={text}
          autoFocus={!('ontouchstart' in window)}
          rows={has ? 8 : 5}
          wrap="soft"
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value)
            // typed over: the formatting that came with it no longer matches
            if (html) setHtml('')
            setMessage(null)
          }}
          onPaste={(e) => {
            const pics = Array.from(e.clipboardData.files)
            if (pics.length) {
              e.preventDefault()
              return void files(pics)
            }
            // pasted into an empty box: keep its formatting too, to offer as "Formatted text"
            const h = e.clipboardData.getData('text/html')
            const t = e.clipboardData.getData('text/plain')
            if (!text.trim() && t) {
              e.preventDefault()
              setPasted(t, h)
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void go()
            }
          }}
        />
        {has && (
          <button type="button" className="icon import-clear" aria-label="Clear" title="Clear" onClick={() => setPasted('')}>
            <X size={16} />
          </button>
        )}
        {dragging && <div className="import-drop-hint">Drop to import</div>}
      </div>
      <div className="import-sources">
        <button type="button" onClick={() => void pasteClipboard()}>
          <ClipboardPaste size={15} /> Paste
        </button>
        <button type="button" onClick={() => fileInput.current?.click()} disabled={busy}>
          <FileUp size={15} /> Files
        </button>
        {server && (
          <button type="button" onClick={() => (scannerAvailable() ? void scanDocument().then(onPhotos).catch(() => {}) : photoInput.current?.click())}>
            {scannerAvailable() ? <ScanLine size={15} /> : <Camera size={15} />} {scannerAvailable() ? 'Scan' : 'Photos'}
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void files(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <input
          ref={photoInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const f = Array.from(e.target.files ?? [])
            e.target.value = ''
            if (f.length) onPhotos(f)
          }}
        />
      </div>
      {kind ? (
        <>
          <div className="import-kinds" role="radiogroup" aria-label="Import it as">
            {choices.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => setChosen(k)}>
                {k === detected && <Sparkles size={13} aria-label="Detected" />}
                {k === 'links' ? `${links.length || linksIn(text.trim()).length} web link${linksIn(text.trim()).length === 1 ? '' : 's'}` : PASTE_KINDS[k].label}
              </button>
            ))}
          </div>
          <p className="hint">
            {PASTE_KINDS[kind].becomes}
            {kind === 'links' &&
              !server &&
              (isPrivate
                ? ' Not into this folder, though: it’s encrypted, and your server has to read the pages. Import them into another folder, or paste the page’s text instead.'
                : ' Importing web pages needs your Nodaro server: connect one in Settings, or paste the page’s text instead.')}
          </p>
          {kind !== 'links' && (
            <label className="import-title">
              Title
              <input value={title} placeholder={titleFor(text, kind)} onChange={(e) => setTitle(e.target.value)} enterKeyHint="done" />
            </label>
          )}
        </>
      ) : (
        <p className="hint">
          It works out what you paste or drop: web links become pages, a table stays a table, Markdown keeps its formatting. Documents (Word, Excel, PDF…) and photos
          of pages {server ? 'are read by your server' : isPrivate ? 'are kept as encrypted files, as this folder is encrypted' : 'need your Nodaro server; Markdown files and backups are read here'}.
        </p>
      )}
      {(message || error) && <p className={message?.startsWith('✅') ? 'hint import-result' : 'error-text import-result'}>{message ?? error}</p>}
      <div className="row">
        <button type="button" onClick={onClose}>
          {message ? 'Done' : 'Cancel'}
        </button>
        <button type="button" className="primary" disabled={!kind || busy || (kind === 'links' && !server)} onClick={() => void go()}>
          {busy ? <Loader2 size={15} className="spin" /> : null} {kind === 'links' ? (links.length > 1 ? `Import ${links.length} pages` : 'Import the page') : 'Make the note'}
        </button>
      </div>
    </>
  )
}

/** Documents from this device – Word, Excel, Pages, PDF, text… – each made a note in this folder. */
function DocumentsTab({ folderId, isPrivate, onClose, onOpen }: { folderId: string | null; isPrivate: boolean; onClose: () => void; onOpen: (noteId: string) => void }) {
  const calibre = useStore(calibreOn, (s) => s.on)
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const go = async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    setMessage(null)
    const r = await importFiles(files, folderId)
    setBusy(false)
    // one note made, nothing to say: open it
    if (r.noteIds.length === 1 && !r.updated && !r.skipped.length && !r.sealed.length && !r.errors.length) {
      onOpen(r.noteIds[0])
      onClose()
      return
    }
    setMessage(importSummary(r))
  }
  return (
    <>
      <p className="hint">
        {IMPORT_KINDS} files become notes you can edit – their headings, lists, tables, links and pictures kept; a spreadsheet as tables, a
        presentation a section per slide. The original file stays at the top of the note, to look at or save. A zip of them keeps its folders. Books ({BOOK_KINDS}) open in the reader. Any other file is kept as a file you can open.
      </p>
      {isSyncConfigured() && !calibre && (
        <p className="hint">
          Books in a Calibre library?{' '}
          <button
            type="button"
            className="text"
            onClick={() => {
              onClose()
              window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'data' }))
            }}
          >
            Connect it in Settings
          </button>{' '}
          to browse it here.
        </p>
      )}
      {isPrivate && <p className="hint">This folder is encrypted, so your server can’t read documents for it: Markdown and zips of it become notes, anything else is kept as an encrypted file.</p>}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void go(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      <div className="photo-pick">
        <button type="button" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 size={16} className="spin" /> : <FileUp size={16} />} {busy ? 'Importing…' : 'Choose files'}
        </button>
      </div>
      {message && <p className="hint import-result">{message}</p>}
      <div className="row">
        <button type="button" onClick={onClose}>
          {message ? 'Done' : 'Cancel'}
        </button>
      </div>
    </>
  )
}
