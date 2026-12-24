import { useEffect, useRef, useState } from 'react'
import { topLayer } from '../lib/layers'
import { BookOpenText, Download, List, Lock, Pencil, X } from 'lucide-react'
import type { NoteData } from '@nodaro/core'
import { useFolderAccess } from '../lib/folderLock'
import { noteSection } from '../lib/printNote'
import { closeReading, closedParts, lastRead, useReadingOrder } from '../lib/readOrder'
import { exportInOrder, printInOrder, withNote } from '../lib/readOrderExport'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'
import { Popover } from './Popover'

type Section = { title: string; body: string; of: number }

/**
 * A folder's notes read in order, as one page over the app: each note a section, its subfolders the
 * parts. It's for reading – the pencil beside a title opens that note to change it, and only that note.
 */
export function ReadThrough({ folderId, at, onOpenNote }: { folderId: string; at: string | null; onOpenNote: (id: string) => void }) {
  const ws = useWorkspace()
  const access = useFolderAccess()
  const folder = ws.folders.find((f) => f.id === folderId && !f.trashedAt)
  const entries = useReadingOrder(folderId)
  const notes = entries.flatMap((e) => (e.kind === 'note' ? [e.note] : []))
  const [sections, setSections] = useState<Record<string, Section>>({})
  const [contents, setContents] = useState(false)
  const [exportMenu, setExportMenu] = useState(false)
  /** being put together to export: how many notes are done */
  const [busy, setBusy] = useState<number | null>(null)
  const exportBtn = useRef<HTMLButtonElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const contentsOpen = useRef(contents)
  contentsOpen.current = contents
  const closed = closedParts(entries)
  const gone = !folder || Boolean(access.lockedFolder(folderId))

  // deleted, or locked again: nothing of it stays on the screen
  useEffect(() => {
    if (gone && ws.loaded) closeReading()
  }, [gone, ws.loaded])

  // the notes one by one, from the top; one that changes (or comes in) is read again
  const have = useRef(new Map<string, number>())
  const wanted = notes.map((n) => `${n.id}:${n.updatedAt}`).join()
  const latest = useRef<NoteData[]>(notes)
  latest.current = notes
  useEffect(() => {
    let off = false
    void (async () => {
      for (const n of latest.current) {
        if (off) return
        if (have.current.get(n.id) === n.updatedAt) continue
        const s = await withNote(n.id, (doc) => noteSection(doc, n.title || 'Untitled', 'screen')).catch(() => ({ title: '', body: '<p class="muted">This note couldn’t be shown.</p>' }))
        if (off) return
        have.current.set(n.id, n.updatedAt)
        setSections((all) => ({ ...all, [n.id]: { ...s, of: n.updatedAt } }))
      }
    })()
    return () => void (off = true)
  }, [wanted])

  // going to a section: held there while the ones above it are still coming in, until you scroll yourself
  const goal = useRef<string | null>(at)
  const go = (id: string) => {
    goal.current = id
    lastRead.set(folderId, id)
    page.current?.querySelector(`[data-section="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' })
  }
  useEffect(() => {
    if (goal.current) go(goal.current)
  }, [sections])
  const free = () => void (goal.current = null)

  // where you are, for the next time it's opened
  const onScroll = () => {
    const top = (page.current?.getBoundingClientRect().top ?? 0) + 60
    let here: string | null = null
    for (const el of page.current?.querySelectorAll<HTMLElement>('section[data-section]') ?? []) {
      if (el.getBoundingClientRect().top > top) break
      here = el.dataset.section!
    }
    // (gone to from the contents or a note: that's the place, even near the end where it can't reach the top)
    if (goal.current) here = goal.current
    if (here) lastRead.set(folderId, here)
    else lastRead.delete(folderId)
  }

  useEffect(() => {
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      // (a menu or window open over it closes first)
      if (e.key !== 'Escape' || !topLayer()?.matches('.read-through')) return
      e.stopPropagation()
      if (contentsOpen.current) setContents(false)
      else closeReading()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  if (gone) return null
  const open = (id: string, from?: string) => {
    lastRead.set(folderId, from ?? id)
    closeReading()
    onOpenNote(id)
  }
  const make = (what: typeof printInOrder | typeof exportInOrder) => async () => {
    setExportMenu(false)
    setBusy(0)
    try {
      const made = await what(folder.name, entries, setBusy)
      const left = [
        made?.missing ? `${made.missing} picture${made.missing === 1 ? '' : 's'} or file${made.missing === 1 ? '' : 's'} not on this device yet` : '',
        closed ? `${closed} locked folder${closed === 1 ? '' : 's'}` : '',
      ].filter(Boolean)
      if (left.length) showToast(`Left out: ${left.join(', and ')}`)
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') showToast(`Couldn’t export it: ${(e as Error).message}`)
    }
    setBusy(null)
  }

  return (
    <div className="read-through" role="dialog" aria-modal="true" aria-label={`Reading: ${folder.name}`}>
      <header className="board-head">
        <BookOpenText size={20} aria-hidden />
        <h2>{folder.name}</h2>
        {busy !== null && (
          <span className="rt-busy" role="status">
            {busy} of {notes.length}…
          </span>
        )}
        <button className="icon" onClick={() => setContents(!contents)} aria-expanded={contents} aria-label="Contents" title="Contents">
          <List size={20} />
        </button>
        <button ref={exportBtn} className="icon" disabled={busy !== null || !notes.length} onClick={() => setExportMenu(!exportMenu)} aria-haspopup="menu" aria-label="Export as one document" title="Export as one document">
          <Download size={19} />
        </button>
        {exportMenu && (
          <Popover anchorRef={exportBtn} align="right" onClose={() => setExportMenu(false)}>
            <div className="menu-label">All of it, as one document</div>
            <button onClick={make(printInOrder)}>Print or save as PDF</button>
            <button onClick={make(exportInOrder)}>Markdown, with its pictures and files</button>
          </Popover>
        )}
        <button ref={close} className="icon" onClick={closeReading} aria-label="Close">
          <X size={20} />
        </button>
      </header>
      <div className="rt-body">
        {contents && (
          <nav className="rt-contents" aria-label="Contents">
            {entries.map((e) => {
              const id = e.kind === 'note' ? e.note.id : e.folder.id
              return (
                <button key={id} style={{ paddingLeft: 12 + e.depth * 16 }} className={e.kind === 'folder' ? 'rt-part' : ''} onClick={() => (matchMedia('(max-width: 699px)').matches && setContents(false), go(id))}>
                  <small>{e.number}</small> <span>{e.kind === 'note' ? e.note.title || 'Untitled' : e.folder.name}</span>
                  {e.kind === 'folder' && e.closed && <Lock size={12} aria-label="Locked" />}
                </button>
              )
            })}
          </nav>
        )}
        <div className="rt-page" ref={page} tabIndex={0} onScroll={onScroll} onWheel={free} onTouchMove={free} onPointerDown={free} onKeyDown={free}>
          <article
            onClick={(e) => {
              const to = (e.target as HTMLElement).closest<HTMLElement>('[data-note]')?.dataset.note
              if (!to) return
              if (notes.some((n) => n.id === to)) go(to)
              else open(to, (e.target as HTMLElement).closest<HTMLElement>('[data-section]')?.dataset.section)
            }}
          >
            {!entries.length && <p className="muted">No notes here yet. Add some to “{folder.name}” and they show up here, one after the other.</p>}
            {entries.map((e) => {
              if (e.kind === 'folder')
                return (
                  <div key={e.folder.id} className="rt-part-title" data-section={e.folder.id}>
                    <h2>{e.folder.name}</h2>
                    {e.closed && (
                      <p className="muted">
                        <Lock size={13} aria-hidden /> Locked. Unlock this folder to read it here.
                      </p>
                    )}
                  </div>
                )
              const s = sections[e.note.id]
              return (
                <section key={e.note.id} data-section={e.note.id} aria-busy={!s}>
                  <header>
                    {/* (made by lib/printNote: everything from the note is escaped there) */}
                    {s?.title ? <h3 dangerouslySetInnerHTML={{ __html: s.title }} /> : <h3>{e.note.title || 'Untitled'}</h3>}
                    <button className="icon" onClick={() => open(e.note.id)} aria-label={`Edit “${e.note.title || 'Untitled'}”`} title="Edit this note">
                      <Pencil size={15} />
                    </button>
                  </header>
                  {s ? <div className="rt-text" dangerouslySetInnerHTML={{ __html: s.body }} /> : <p className="muted">Loading…</p>}
                </section>
              )
            })}
          </article>
        </div>
      </div>
    </div>
  )
}
