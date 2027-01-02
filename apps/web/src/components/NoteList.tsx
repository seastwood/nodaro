import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { canOpenBeside, openBeside, openInNewTab } from '../lib/noteTabs'
import { useFeature } from '../lib/features'
import type { LookTarget } from './LookDialog'
import { later } from '../lib/later'
import { FolderGlyph, TintText, folderColor } from '../lib/folderLook'
import { Popover } from './Popover'
import { ExpandButton } from './ExpandButton'
import { LockedScreen } from './LockedScreen'
import { useFolderAccess } from '../lib/folderLock'
import { FieldsMenuItems } from './FieldsMenuItems'
import { OrderMenuItems, StepItems } from './OrderMenuItems'
import { StudyMenuItem } from './StudyMenuItem'
import { PackageMenuItem } from './PackageMenuItem'
import { ArchiveFolderItem, ArchiveNoteItem } from './ArchiveMenuItem'
import { localText } from '../lib/search'
import { openReading, useOrderedBy, useReadingOrder } from '../lib/readOrder'
import { Archive, ArchiveRestore, Search, PenOff, ArrowUpDown, Folder, Lock, ChevronRight, ChevronLeft, Copy, Import, FolderInput, PanelLeft, Pin, SquarePen, RotateCcw, Trash2, LayoutTemplate, Sparkles, Paperclip, CircleCheck, Hash, Users, BookOpen, MoreHorizontal, PinOff, MessageCircleQuestion, CheckSquare, PanelLeftClose, Link2, Loader2, ListTodo, NotebookTabs, Pencil, PanelTop, Columns2, FolderPlus, Palette, BookOpenText, ListPlus } from 'lucide-react'
import {
  createFolder,
  createNote,
  compareByOrder,
  effectiveFolderId,
  folderArchived,
  getNotes,
  getSettings,
  moveNote,
  placeNotes,
  readNote,
  restoreFolder,
  sortNotes,
  updateFolder,
  updateNote,
  type NoteData,
  type SortMode,
  folderRules,
  noteReadOnly,
  sortFolders,
} from '@nodaro/core'
import { useWorkspace, workspaceDoc } from '../lib/workspace'
import { newNoteFromTemplate } from '../lib/templates'
import { startMeeting } from '../lib/meeting'
import { useProgressive } from '../lib/progressive'
import { addFilesToFolder, fileKind, formatSize } from '../lib/files'
import { getDrag, isFolderDrag, isListDrag, ProjectMenuItems, setDrag, type View } from './Sidebar'
import { SORT_LABELS, SortChoices, sortDirection } from './SortChoices'
import { NoteRow } from './NoteRow'
import { row } from '../lib/keyboardNav'
import { setListedNotes } from '../lib/stepNote'
import { RecentStrip } from './RecentStrip'
import { isLocalSort, setLocalSort, sortByFolder, sortByViewed, useLocalSort, type ListSort } from '../lib/listSort'
import { useNoteViews, viewedAt } from '../lib/recentNotes'
import { type NoteWork, noteWork, useProjectWork, useRunningAutomations } from '../lib/jobs'
import { watchAutomation } from '../lib/terminal'
import { archiveNotes, askWhereTo, deleteNotesForever, emptyTrashUndoable, takeOutNotes, moveFolderTo, moveNotes, okToEncrypt, trashFolderUndoable, pinNotes, restoreNotes, tagNotes, trashNotes } from '../lib/noteActions'
import { duplicateNote, saveAsTemplate } from '../lib/templates'
import { openAskChat } from '../lib/askChat'
import { useStore } from '../lib/store'
import { openFolder } from '../lib/folderFold'
import { loadRefs, openRefs, refsStore } from '../lib/refs'
import { copyFolderLink, copyNoteLink } from '../lib/copyNoteLink'
import { showToast } from '../lib/toast'
import { NoteIcon } from './NoteIcon'
import { useGuideHidden } from '../lib/guide'

// not needed to show the notes: loaded once the app is idle (below), or when first opened
const LookDialog = later(() => import('./LookDialog').then((m) => m.LookDialog))
const loadDueList = () => import('./DueList')
const loadTasksList = () => import('./TasksList')
const DueList = lazy(() => loadDueList().then((m) => ({ default: m.DueList })))
const TasksList = lazy(() => loadTasksList().then((m) => ({ default: m.TasksList })))
// opened now and then: loaded the first time it is
const WebImportDialog = lazy(() => import('./WebImportDialog').then((m) => ({ default: m.WebImportDialog })))
const ServerGuide = lazy(() => import('./ServerGuide').then((m) => ({ default: m.ServerGuide })))

interface Props {
  view: View
  noteId: string | null
  /** `find`: where in the note to land (a due item's or a to-do's text) */
  onOpen: (id: string, find?: string) => void
  onBack?: () => void
  /** show/hide the folders panel (iPad and desktop) */
  onToggleFolders?: () => void
  /** put this list away, the folders staying (computer, with the folders showing) */
  onHide?: () => void
  /** iPad / computer: the column is widened over the note area */
  expanded?: boolean
  onToggleExpand?: () => void
  onMoveNote: (id: string) => void
  /** move several notes (pick a folder) */
  onMoveNotes: (ids: string[]) => void
  /** a subfolder was tapped */
  onOpenFolder?: (folderId: string) => void
  /** back to the archive, from a folder in it */
  onOpenArchive?: () => void
  onMoveFolder: (folderId: string) => void
  /** a phone: one screen at a time */
  narrow?: boolean
}

function formatDate(ts: number) {
  const d = new Date(ts)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const diff = (now.getTime() - ts) / 86400000
  if (diff < 7) return d.toLocaleDateString(undefined, { weekday: 'long' })
  return d.toLocaleDateString()
}

/** in the "Last viewed" order, a note's date is when it was opened on this device */
const viewedText = (at: number | null, known: boolean) => (at ? `Viewed ${formatDate(at)}` : known ? 'Viewed earlier' : 'Not viewed here')

export function NoteList({ view, noteId, onOpen, onBack, onToggleFolders, onHide, expanded, onToggleExpand, onMoveNote, onMoveNotes, onOpenFolder, onOpenArchive, onMoveFolder, narrow }: Props) {
  const chatOn = useFeature('chat')
  // how many references each note has (the notes Ask reads with it)
  const allRefs = useStore(refsStore, (s) => s.all)
  useEffect(() => void loadRefs(), [])
  // Due and Tasks, ready before they're opened
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 200))
    idle(() => void Promise.all([loadDueList(), loadTasksList()]).catch(() => undefined))
  }, [])
  const liveRef = (id: string) => {
    const m = getNotes(workspaceDoc).get(id)
    return Boolean(m && !readNote(m).trashedAt)
  }
  const ws = useWorkspace()
  const guideHidden = useGuideHidden()
  // where AI works now, or to-dos wait for it: marked on those notes
  const projectWork = useProjectWork()
  const runningAutos = useRunningAutomations()
  const aiHere = useMemo(() => noteWork(projectWork, runningAutos), [projectWork, runningAutos])
  // read only (the note, or a folder it's in): marked in the list
  const folderRuleMap = useMemo(() => folderRules(ws.folders), [ws.folders])
  const [sortMenu, setSortMenu] = useState(false)
  const sortBtn = useRef<HTMLButtonElement>(null)
  const [dropAt, setDropAt] = useState<string | null>(null)
  // a note a to-do picked up by its ⋯ button can be dropped on (lib/todoGrab.ts)
  const canTakeTodo = (n: NoteData) =>
    view.kind !== 'trash' && view.kind !== 'archive' && n.id !== noteId && !n.template && !n.file && !n.sealedMeta && !noteReadOnly(n, folderRuleMap).readOnly
  /** select mode: several notes at once */
  const [selecting, setSelecting] = useState(false)
  // the ••• menu of a note in the list
  const [menuFor, setMenuFor] = useState<{ id: string; anchor: { current: HTMLElement | null } } | null>(null)
  // the ••• menu of a folder or binder in the list
  const [folderMenu, setFolderMenu] = useState<{ id: string; anchor: { current: HTMLElement | null } } | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const lastPicked = useRef<string | null>(null)
  const stopSelecting = () => {
    setSelecting(false)
    setSelected(new Set())
  }
  // a different list: start over
  useEffect(() => stopSelecting(), [view.kind, view.kind === 'folder' ? view.folderId : view.kind === 'tag' ? view.tag : ''])
  useEffect(() => {
    if (!selecting) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && stopSelecting()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selecting])

  const liveFolders = useMemo(() => new Set(ws.folders.filter((f) => !f.trashedAt).map((f) => f.id)), [ws.folders])
  const folder = view.kind === 'folder' ? ws.folders.find((f) => f.id === view.folderId) : undefined
  // a folder in the archive shows what's in it; elsewhere the archive's notes and folders stay out
  const inArchive = view.kind === 'archive' || (view.kind === 'folder' && ws.archivedFolderIds.has(view.folderId))
  const allHere = inArchive ? ws.openNotes : ws.notes
  const foldersHere = inArchive ? ws.folders : ws.activeFolders
  /** words to find in the archive */
  const [find, setFind] = useState('')
  useEffect(() => setFind(''), [view.kind])
  const access = useFolderAccess()
  const lockedBy = view.kind === 'folder' && access.lockedFolder(view.folderId) ? access.lockOwner(view.folderId) : null
  // a folder read in order (core/order.ts): its notes and parts numbered, always in the order they were dragged into
  const ordered = useOrderedBy(folder?.id)
  const readEntries = useReadingOrder(ordered?.id)
  const numbers = useMemo(() => new Map(readEntries.map((e) => [e.kind === 'note' ? e.note.id : e.folder.id, e.number])), [readEntries])
  const allSort = (getSettings(workspaceDoc).get('allSort') as SortMode) ?? 'updated'
  // All Notes and "Not in a folder" also have orders kept on this device (last viewed, folder)
  const localSort = useLocalSort()
  const ownSort = view.kind === 'all' || (view.kind === 'unfiled' && localSort.mode !== 'folder') ? localSort.mode : null
  const views = useNoteViews()
  const sort: ListSort = ordered ? 'manual' : folder ? folder.sort : (ownSort ?? (view.kind === 'all' || view.kind === 'unfiled' ? allSort : 'updated'))
  const allReverse = Boolean(getSettings(workspaceDoc).get('allSortReverse'))
  const reverse = folder ? folder.sortReverse : ownSort ? localSort.reverse : view.kind === 'all' || view.kind === 'unfiled' ? allReverse : false

  /** the name of the folder a note is in, or null */
  const folderName = useMemo(() => {
    const names = new Map(ws.folders.map((f) => [f.id, f.name]))
    return (n: NoteData) => names.get(effectiveFolderId(n, liveFolders) ?? '') ?? null
  }, [ws.folders, liveFolders])
  // (only the "Last viewed" order changes when a note is opened)
  const sortViews = sort === 'viewed' ? views : null
  const notes: NoteData[] = useMemo(() => {
    const inOrder = (list: NoteData[]) =>
      sort === 'viewed' ? sortByViewed(list, sortViews ?? {}, reverse) : sort === 'folder' ? sortByFolder(list, folderName, reverse) : sortNotes(list, sort, reverse)
    if (view.kind === 'trash') return sortNotes(ws.notes.filter((n) => n.trashedAt), 'updated')
    if (view.kind === 'archive') {
      const words = find.toLowerCase().split(/\s+/).filter(Boolean)
      const by = (a: NoteData, b: NoteData) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0) || b.updatedAt - a.updatedAt
      // (looking for something: in the archived folders too)
      if (!words.length) return ws.archivedNotes.filter((n) => !folderArchived(n.folderId, folderRuleMap)).sort(by)
      return ws.archivedNotes
        .filter((n) => {
          const text = `${n.title}\n${n.snippet}\n${n.tags.map((t) => `#${t}`).join(' ')}\n${localText(n.id) ?? ''}`.toLowerCase()
          return words.every((w) => text.includes(w))
        })
        .sort(by)
    }
    if (view.kind === 'templates') return sortNotes(ws.notes.filter((n) => !n.trashedAt && n.template), 'title')
    if (view.kind === 'folder') {
      const here = allHere.filter((n) => !n.trashedAt && !n.template && effectiveFolderId(n, liveFolders) === view.folderId)
      return ordered ? here.sort(compareByOrder) : inOrder(here)
    }
    if (view.kind === 'all') return inOrder(ws.notes.filter((n) => !n.trashedAt && !n.template))
    if (view.kind === 'unfiled') return inOrder(ws.notes.filter((n) => !n.trashedAt && !n.template && !effectiveFolderId(n, liveFolders)))
    if (view.kind === 'tag') return sortNotes(ws.notes.filter((n) => !n.trashedAt && !n.template && n.tags.includes(view.tag)), 'updated')
    return []
  }, [ws.notes, ws.archivedNotes, allHere, folderRuleMap, find, view, sort, reverse, liveFolders, sortViews, folderName, ordered])

  // a folder's own folders, listed above its notes
  // the folder this one is in (a subfolder's way back up)
  const parentFolder = useMemo(() => {
    if (view.kind !== 'folder') return null
    const parentId = ws.folders.find((f) => f.id === view.folderId)?.parentId
    return parentId ? (ws.folders.find((f) => f.id === parentId && !f.trashedAt) ?? null) : null
  }, [view, ws.folders])
  const subfolders = useMemo(() => {
    if (view.kind === 'archive') {
      const words = find.toLowerCase().split(/\s+/).filter(Boolean)
      return ws.folders
        .filter((f) => ws.archivedFolderIds.has(f.id) && (words.length ? words.every((w) => f.name.toLowerCase().includes(w)) : !(f.parentId && ws.archivedFolderIds.has(f.parentId))))
        .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
    }
    if (view.kind !== 'folder') return []
    return sortFolders(
      foldersHere.filter((f) => !f.trashedAt && f.parentId === view.folderId),
      ordered ? 'manual' : (folder?.sort ?? 'manual'),
      folder?.sortReverse,
    )
  }, [ws.folders, ws.archivedFolderIds, foldersHere, find, view, folder?.sort, folder?.sortReverse, ordered])
  const inFolder = useMemo(() => {
    const count = new Map<string, number>()
    if (!subfolders.length) return count
    for (const n of allHere) {
      if (n.trashedAt || n.template) continue
      const f = effectiveFolderId(n, liveFolders)
      if (f) count.set(f, (count.get(f) ?? 0) + 1)
    }
    for (const f of foldersHere) if (!f.trashedAt && f.parentId) count.set(`/${f.parentId}`, (count.get(`/${f.parentId}`) ?? 0) + 1)
    return count
  }, [allHere, foldersHere, subfolders.length, liveFolders])
  const [dropOn, setDropOn] = useState<{ id: string; where: 'into' | 'before' | 'after' } | null>(null)

  const title =
    view.kind === 'all'
      ? 'All Notes'
      : view.kind === 'unfiled'
        ? 'Not in a folder'
      : view.kind === 'trash'
        ? 'Recently Deleted'
      : view.kind === 'archive'
        ? 'Archive'
        : view.kind === 'tag'
            ? `#${view.tag}`
            : view.kind === 'templates'
              ? 'Templates'
              : view.kind === 'due'
                ? 'Calendar'
              : view.kind === 'tasks'
                ? 'Tasks'
              : (folder?.name ?? 'Folder')

  const titleTint = folder && !selecting ? folderColor(folder, ws.workspaceFolder) : null

  const setSort = (m: ListSort, turned: boolean) => {
    if (isLocalSort(m)) return setLocalSort(m, turned)
    if (!folder) setLocalSort(null)
    if (folder) updateFolder(workspaceDoc, folder.id, { sort: m, sortReverse: turned })
    else workspaceDoc.transact(() => (getSettings(workspaceDoc).set('allSort', m), getSettings(workspaceDoc).set('allSortReverse', turned)))
  }

  /** A binder in this folder: notes kept together, out of the folder panel. */
  const newBinder = () => {
    if (view.kind !== 'folder') return
    const name = window.prompt('Name the binder', 'New Binder')?.trim()
    if (!name) return
    onOpenFolder?.(createFolder(workspaceDoc, { name, parentId: view.folderId, kind: 'binder' }))
  }
  /** a folder being made or edited, or a note's title colour */
  const [look, setLook] = useState<LookTarget | null>(null)

  const newNote = () => {
    const id = createNote(workspaceDoc, { folderId: view.kind === 'folder' ? view.folderId : null })
    if (view.kind === 'templates') updateNote(workspaceDoc, id, { template: true })
    onOpen(id)
  }
  /** in a folder read in order: a new note right after one of its notes */
  const newNoteAfter = (id: string) => {
    if (view.kind !== 'folder') return
    const next = notes[notes.findIndex((n) => n.id === id) + 1]
    const made = createNote(workspaceDoc, { folderId: view.folderId })
    placeNotes(workspaceDoc, [made], view.folderId, next?.id ?? null)
    onOpen(made)
  }
  // Add files straight into the folder (each becomes an item holding the file)
  const filesInput = useRef<HTMLInputElement>(null)
  const canAddFiles = view.kind === 'folder' || view.kind === 'all' || view.kind === 'unfiled'
  const addFiles = async (files: File[]) => {
    if (!files.length) return
    try {
      const ids = await addFilesToFolder(files, view.kind === 'folder' ? view.folderId : null)
      if (ids.length === 1) onOpen(ids[0])
    } catch (e) {
      showToast((e as Error).message) // (a book into a locked folder)
    }
  }
  const [fileDrop, setFileDrop] = useState(false)
  const templates = useMemo(() => sortNotes(ws.notes.filter((n) => !n.trashedAt && n.template), 'title'), [ws.notes])
  const [templateMenu, setTemplateMenu] = useState(false)
  const templateBtn = useRef<HTMLButtonElement>(null)
  // narrow list: the less-used buttons move into this ⋯ menu (CSS shows it, see .lh-extra)
  const [moreMenu, setMoreMenu] = useState(false)
  const moreBtn = useRef<HTMLButtonElement>(null)
  const fromTemplate = async (templateId: string) => {
    setTemplateMenu(false)
    try {
      onOpen(await newNoteFromTemplate(templateId, view.kind === 'folder' ? view.folderId : null))
    } catch (e) {
      showToast((e as Error).message) // (into a locked folder)
    }
  }

  const folderDropPosition = (e: React.DragEvent, folderDrag: boolean) => {
    if (!folderDrag || !folder) return 'into'
    const bounds = e.currentTarget.getBoundingClientRect()
    const y = (e.clientY - bounds.top) / bounds.height
    return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into'
  }

  const dragOverFolder = (e: React.DragEvent, id: string, up = false) => {
    if (!isListDrag(e)) return
    e.preventDefault()
    const where = up ? 'into' : folderDropPosition(e, isFolderDrag(e))
    setDropOn((hint) => hint?.id === id && hint.where === where ? hint : { id, where })
  }

  const dropOnFolder = (e: React.DragEvent, id: string, up = false) => {
    setDropOn(null)
    const p = getDrag(e)
    if (!p) return
    e.preventDefault()
    e.stopPropagation()
    if (p.kind === 'note') return moveNotes(p.ids ?? [p.id], id)
    if (p.kind !== 'folder' || p.id === id) return
    const where = up ? 'into' : folderDropPosition(e, true)
    if (where === 'into') {
      if (ws.folders.find((f) => f.id === p.id)?.parentId !== id) moveFolderTo(p.id, id)
      return
    }
    if (!folder) return
    const siblings = sortFolders(subfolders.filter((f) => f.id !== p.id), 'manual')
    const index = siblings.findIndex((f) => f.id === id)
    if (index >= 0 && moveFolderTo(p.id, folder.id, index + (where === 'after' ? 1 : 0)) && sort !== 'manual') setSort('manual', false)
  }

  const folderInPanel = folder && !lockedBy && !selecting ? folder.id : null
  const onDropNote = (e: React.DragEvent, target: NoteData, index: number) => {
    e.preventDefault()
    setDropAt(null)
    const p = getDrag(e)
    if (p?.kind !== 'note' || p.id === target.id || view.kind !== 'folder') return
    // (dragged here from another window, it may be new to this folder)
    if (!okToEncrypt([p.id], view.folderId)) return
    // read in order: the dragged notes go in front of the one they're dropped on (or to the end)
    if (ordered) return placeNotes(workspaceDoc, p.ids ? notes.filter((n) => p.ids!.includes(n.id)).map((n) => n.id) : [p.id], view.folderId, index >= 0 ? target.id : null)
    // Dragging to reorder switches the folder to manual order.
    if (sort !== 'manual') updateFolder(workspaceDoc, view.folderId, { sort: 'manual' })
    const others = notes.filter((n) => n.id !== p.id && !n.pinned)
    const idx = Math.max(0, others.findIndex((n) => n.id === target.id))
    moveNote(workspaceDoc, p.id, view.folderId, index >= 0 ? idx : others.length)
  }

  const [webImport, setWebImport] = useState(false)
  const trashedFolders = view.kind === 'trash' ? ws.folders.filter((f) => f.trashedAt) : []
  // an empty library (no notes anywhere, not just here): the guide to what the server adds, in All Notes
  const firstRun = view.kind === 'all' && ws.loaded && !guideHidden && !ws.allNotes.some((n) => !n.trashedAt && !n.template)
  // big folders: rows in pieces as you scroll (the open note always shown)
  // "next note" (a controller, the keyboard) goes through the list as it's shown here
  useEffect(() => {
    if (notes.length && view.kind !== 'trash' && view.kind !== 'templates') setListedNotes(notes.map((n) => n.id))
  }, [notes, view.kind])
  const shown = useProgressive(notes.length, JSON.stringify(view), notes.findIndex((n) => n.id === noteId))
  // (Calendar and Tasks have lists of their own in it; an empty one only says so)
  const isGrid = view.kind !== 'due' && view.kind !== 'tasks' && notes.length + subfolders.length + trashedFolders.length > 0
  const canSelect = notes.length > 0 && view.kind !== 'due' && view.kind !== 'tasks'
  const ids = [...selected].filter((id) => notes.some((n) => n.id === id))

  const clickRow = (e: React.MouseEvent, n: NoteData) => {
    const toggle = selecting || e.metaKey || e.ctrlKey
    if (e.shiftKey && (selecting || noteId)) {
      // a range, from the last picked (or open) note to this one
      const from = notes.findIndex((x) => x.id === (lastPicked.current ?? noteId))
      const to = notes.findIndex((x) => x.id === n.id)
      if (from >= 0 && to >= 0) {
        const next = new Set(selected)
        for (const x of notes.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(x.id)
        setSelected(next)
        setSelecting(true)
        lastPicked.current = n.id
        return
      }
    }
    if (toggle) {
      const next = new Set(selected)
      // ⌘-click with nothing selected yet: start from the open note too
      if (!selecting && noteId && noteId !== n.id && notes.some((x) => x.id === noteId)) next.add(noteId)
      if (next.has(n.id)) next.delete(n.id)
      else next.add(n.id)
      setSelected(next)
      setSelecting(true)
      lastPicked.current = n.id
      return
    }
    if (view.kind !== 'trash') onOpen(n.id)
  }

  // the notes you had open before this one: a card at the foot of the list (not on a phone, where
  // they're on the Search screen and the list keeps the whole height)
  const recentStrip = !narrow && !selecting && view.kind !== 'trash' ? <RecentStrip noteId={noteId} onOpen={onOpen} /> : null

  return (
    <section
      className={`note-list${fileDrop ? ' file-drop' : ''}`}
      onDragOver={(e) => {
        if (folderInPanel && isFolderDrag(e) && !(e.target as HTMLElement).closest('.subfolder-row, .list-up')) {
          dragOverFolder(e, folderInPanel, true)
        }
        if (canAddFiles && e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setFileDrop(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setFileDrop(false)
          setDropOn(null)
        }
      }}
      onDrop={(e) => {
        if (folderInPanel && isFolderDrag(e)) return dropOnFolder(e, folderInPanel, true)
        if (!canAddFiles || !e.dataTransfer.files.length) return
        e.preventDefault()
        setFileDrop(false)
        void addFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <header className="list-head">
        {onBack && (
          <button className="icon" onClick={onBack} aria-label="Back to folders">
            <ChevronLeft size={22} />
          </button>
        )}
        {onToggleFolders && (
          <button className="icon" onClick={onToggleFolders} aria-label="Show folders" title="Show folders">
            <PanelLeft size={20} />
          </button>
        )}
        <span className="list-head-gap" />
        {onHide && (
          <button className="icon" onClick={onHide} aria-label="Hide this list" title="Hide this list – the folders stay">
            <PanelLeftClose size={20} />
          </button>
        )}
        {onToggleExpand && <ExpandButton expanded={Boolean(expanded)} onToggle={onToggleExpand} />}
        {canSelect && (
          <button
            className={`icon lh-extra${selecting ? ' on' : ''}`}
            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
            aria-label={selecting ? 'Done selecting' : 'Select notes'}
            title={selecting ? 'Done (Esc)' : 'Select several notes (or ⌘-click / Shift-click)'}
          >
            <CircleCheck size={19} />
          </button>
        )}
        {view.kind !== 'trash' && view.kind !== 'archive' && view.kind !== 'templates' && view.kind !== 'tag' && view.kind !== 'due' && view.kind !== 'tasks' && !ordered && (
          <div className="menu-anchor">
            <button ref={sortBtn} className="icon" onClick={() => setSortMenu(!sortMenu)} aria-label="Sort" title={`Sorted by ${SORT_LABELS[sort]}${sort === 'manual' ? '' : ` (${sortDirection(sort, reverse).toLowerCase()})`}`}>
              <ArrowUpDown size={18} />
            </button>
            {sortMenu && (
              <Popover anchorRef={sortBtn} align="right" onClose={() => setSortMenu(false)}>
                <div className="menu-label">Sort notes by</div>
                <SortChoices<ListSort> sort={sort} reverse={reverse} onChange={setSort} manual={view.kind === 'folder'} extra={view.kind === 'all' ? ['viewed', 'folder'] : view.kind === 'unfiled' ? ['viewed'] : []} />
              </Popover>
            )}
          </div>
        )}
        {view.kind === 'trash' ? (
          notes.length + trashedFolders.length > 0 && (
            <button className="text danger" onClick={() => confirm('Permanently delete everything in Recently Deleted?') && void emptyTrashUndoable()}>
              Empty
            </button>
          )
        ) : view.kind === 'archive' ? null : (
          <>
            {templates.length > 0 && view.kind !== 'templates' && (
              <div className="menu-anchor lh-extra">
                <button ref={templateBtn} className="icon" onClick={() => setTemplateMenu(!templateMenu)} aria-label="New from template" title="New from template">
                  <LayoutTemplate size={19} />
                </button>
                {templateMenu && (
                  <Popover anchorRef={templateBtn} align="right" onClose={() => setTemplateMenu(false)}>
                    <div className="menu-label">New note from template</div>
                    {templates.map((t) => (
                      <button key={t.id} onClick={() => void fromTemplate(t.id)}>
                        {t.title || 'Untitled template'}
                      </button>
                    ))}
                  </Popover>
                )}
              </div>
            )}
            {canAddFiles && (
              <>
                <button className="icon lh-extra" onClick={() => filesInput.current?.click()} aria-label="Add files" title="Add files (PDFs, documents, spreadsheets…)">
                  <Paperclip size={19} />
                </button>
                <input
                  ref={filesInput}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? [])
                    e.target.value = ''
                    void addFiles(files)
                  }}
                />
              </>
            )}
            {view.kind !== 'templates' && (
              <button className="icon lh-extra" onClick={() => setWebImport(true)} aria-label="Import" title="Import: paste text or links, or add web pages, PDFs, photos of pages and documents">
                <Import size={19} />
              </button>
            )}
            {view.kind !== 'templates' && (
              <button className="icon lh-extra" onClick={() => void startMeeting(view.kind === 'folder' ? view.folderId : null).then(onOpen, (e: Error) => showToast(e.message))} aria-label="New meeting" title="New meeting – records, then writes a summary, decisions and action items">
                <Users size={19} />
              </button>
            )}
            <div className={`menu-anchor lh-more${view.kind === 'folder' ? ' always' : ''}`}>
              <button ref={moreBtn} className="icon" onClick={() => setMoreMenu(!moreMenu)} aria-label="More" title="More">
                <MoreHorizontal size={20} />
              </button>
              {moreMenu && (
                <Popover anchorRef={moreBtn} align="right" onClose={() => setMoreMenu(false)}>
                  <div onClick={() => setMoreMenu(false)}>
                    {canSelect && (
                      <button onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
                        <CircleCheck size={16} /> {selecting ? 'Done selecting' : 'Select notes'}
                      </button>
                    )}
                    {canAddFiles && (
                      <button onClick={() => filesInput.current?.click()}>
                        <Paperclip size={16} /> Add files
                      </button>
                    )}
                    {view.kind === 'folder' && !lockedBy && (
                      <button onClick={() => setLook({ kind: 'new', parentId: view.folderId })}>
                        <FolderPlus size={16} /> New subfolder
                      </button>
                    )}
                    {view.kind === 'folder' && !lockedBy && (
                      <button onClick={newBinder} title="A binder keeps notes together in this list, without adding to the folders on the left">
                        <NotebookTabs size={16} /> New binder
                      </button>
                    )}
                    {folder && !lockedBy && (
                      <button onClick={() => setLook({ kind: 'folder', id: folder.id })}>
                        <Pencil size={16} /> {folder.kind === 'binder' ? 'Edit binder…' : 'Edit folder…'}
                      </button>
                    )}
                    {folder && !lockedBy && <StudyMenuItem folderId={folder.id} onDone={() => setMoreMenu(false)} />}
                    {folder && !lockedBy && <OrderMenuItems folder={folder} onDone={() => setMoreMenu(false)} />}
                    {folder && !lockedBy && <FieldsMenuItems folder={folder} onDone={() => setMoreMenu(false)} />}
                    {folder && !lockedBy && <PackageMenuItem folderId={folder.id} onDone={() => setMoreMenu(false)} />}
                    {folder && !lockedBy && <ArchiveFolderItem folderId={folder.id} onDone={() => setMoreMenu(false)} />}
                    {view.kind !== 'templates' && (
                      <button onClick={() => setWebImport(true)}>
                        <Import size={16} /> Import
                      </button>
                    )}
                    {view.kind !== 'templates' && (
                      <button onClick={() => void startMeeting(view.kind === 'folder' ? view.folderId : null).then(onOpen, (e: Error) => showToast(e.message))}>
                        <Users size={16} /> New meeting
                      </button>
                    )}
                    {templates.length > 0 && view.kind !== 'templates' && (
                      <>
                        <div className="menu-label">New note from template</div>
                        {templates.map((t) => (
                          <button key={t.id} onClick={() => void fromTemplate(t.id)}>
                            <LayoutTemplate size={16} /> {t.title || 'Untitled template'}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                </Popover>
              )}
            </div>
            <button className="icon primary" onClick={newNote} aria-label={view.kind === 'templates' ? 'New template' : 'New note'} title={view.kind === 'templates' ? 'New template' : 'New note'}>
              <SquarePen size={20} />
            </button>
          </>
        )}
      </header>
      {/* in a subfolder: back up to the folder it's in (drop notes on it to move them up) */}
      {folder && inArchive && !selecting && !(parentFolder && ws.archivedFolderIds.has(parentFolder.id)) && (
        <button className="list-up" onClick={onOpenArchive} title="Back to the archive">
          <ChevronLeft size={16} /> <Archive size={14} /> Archive
        </button>
      )}
      {parentFolder && !selecting && (!inArchive || ws.archivedFolderIds.has(parentFolder.id)) && (
        <button
          className={`list-up${dropOn?.id === parentFolder.id ? ' drop-into' : ''}`}
          onClick={() => onOpenFolder?.(parentFolder.id)}
          title={`Back to “${parentFolder.name}”`}
          onDragOver={(e) => dragOverFolder(e, parentFolder.id, true)}
          onDragLeave={() => setDropOn(null)}
          onDrop={(e) => dropOnFolder(e, parentFolder.id, true)}
        >
          <ChevronLeft size={16} /> <FolderGlyph folder={parentFolder} size={14} /> {parentFolder.name}
        </button>
      )}
      {/* the folder's name on a line of its own, under the buttons – not squeezed between them */}
      <h2 className={`list-title${dropOn?.id === folderInPanel ? ' drop-into' : ''}`}>
        {!selecting && folder && (folder.icon || folder.kind === 'binder') && <FolderGlyph folder={folder} size={20} className="title-glyph" />}
        <TintText color={titleTint}>{selecting ? (selected.size ? `${selected.size} selected` : 'Select notes') : title}</TintText>
      </h2>

      {view.kind === 'archive' && !selecting && (ws.archivedNotes.length > 0 || Boolean(find)) && (
        <label className="archive-find">
          <Search size={15} aria-hidden />
          <input type="search" placeholder="Find in the archive" aria-label="Find in the archive" value={find} onChange={(e) => setFind(e.target.value)} />
        </label>
      )}
      {ordered && folder && !lockedBy && !selecting && (notes.length > 0 || subfolders.length > 0) && (
        <button className="order-read" onClick={() => openReading(folder.id)} title="Its notes one after the other, on one page">
          <BookOpenText size={16} aria-hidden /> Read as one page
        </button>
      )}

      {lockedBy && <LockedScreen folderId={lockedBy} what="folder" />}
      <ul className="notes" hidden={Boolean(lockedBy)} {...(isGrid ? { role: 'grid', 'aria-label': title, 'aria-multiselectable': selecting || undefined } : {})}>
        <Suspense fallback={null}>
          {view.kind === 'due' && <DueList activeNoteId={noteId} onOpen={onOpen} />}
          {view.kind === 'tasks' && <TasksList activeNoteId={noteId} onOpen={onOpen} />}
        </Suspense>

        {trashedFolders.map((f) => (
          <li key={f.id} className="note-row trashed-folder" role="row">
            <div className="note-title" role="gridcell">
              📁 {f.name}
            </div>
            <div className="row-actions" role="gridcell">
              <button onClick={() => restoreFolder(workspaceDoc, f.id)}>
                <RotateCcw size={14} /> Restore folder
              </button>
            </div>
          </li>
        ))}

        {!selecting &&
          subfolders.map((f) => {
            const notesIn = inFolder.get(f.id) ?? 0
            const foldersIn = inFolder.get(`/${f.id}`) ?? 0
            const locked = access.lockedFolder(f.id)
            const holds = locked ? 'Locked' : [foldersIn ? `${foldersIn} folder${foldersIn === 1 ? '' : 's'}` : '', `${notesIn} note${notesIn === 1 ? '' : 's'}`].filter(Boolean).join(' · ')
            return (
              <li
                key={f.id}
                {...row('folder', { role: 'row', label: [f.name, f.kind === 'binder' ? 'binder' : 'folder', holds].join(', ') })}
                className={`note-row subfolder-row${f.kind === 'binder' ? ' binder-row' : ''}${dropOn?.id === f.id ? ` drop-${dropOn.where}` : ''}`}
                onClick={() => onOpenFolder?.(f.id)}
                draggable={!locked}
                onDragStart={(e) => setDrag(e, { kind: 'folder', id: f.id })}
                onDragEnd={() => setDropOn(null)}
                onDragOver={(e) => dragOverFolder(e, f.id)}
                onDragLeave={() => setDropOn(null)}
                onDrop={(e) => dropOnFolder(e, f.id)}
              >
                <div className="note-title" role="gridcell">
                  {numbers.has(f.id) && <span className="order-number">{numbers.get(f.id)}</span>}
                  <FolderGlyph folder={f} size={15} className="file-mark" />{' '}
                  <TintText color={folderColor(f, ws.workspaceFolder)}>{f.name}</TintText>
                  {locked && <Lock size={12} className="pin" aria-label="Locked" />}
                </div>
                <div className="note-meta" role="gridcell">
                  <span className="note-snippet">{holds}</span>
                </div>
                {!locked && (
                  <span role="gridcell">
                  <button
                    className={`row-more${folderMenu?.id === f.id ? ' open' : ''}`}
                    aria-label={f.kind === 'binder' ? 'Binder actions' : 'Folder actions'}
                    aria-haspopup="menu"
                    aria-expanded={folderMenu?.id === f.id}
                    title="More"
                    onClick={(e) => {
                      e.stopPropagation()
                      setFolderMenu(folderMenu?.id === f.id ? null : { id: f.id, anchor: { current: e.currentTarget } })
                    }}
                  >
                    <MoreHorizontal size={18} />
                  </button>
                  </span>
                )}
                <ChevronRight size={16} className="subfolder-go" />
              </li>
            )
          })}
        {notes.slice(0, shown.limit).map((n, i) => (
          <NoteRow
            key={n.id}
            id={n.id}
            className={`note-row${n.id === noteId && !selecting ? ' active' : ''}${dropAt === n.id ? ' drop-before' : ''}`}
            label={[
              numbers.get(n.id),
              n.title || 'New Note',
              n.pinned && 'pinned',
              n.book && 'book',
              n.file && fileKind(n.file.name, n.file.mime),
              noteReadOnly(n, folderRuleMap).readOnly && 'read only',
              sort === 'viewed' ? viewedText(viewedAt(views, n.id), Boolean(views[n.id])) : formatDate(n.updatedAt),
            ]
              .filter(Boolean)
              .join(', ')}
            selecting={selecting}
            selected={selected.has(n.id)}
            draggable={view.kind !== 'trash'}
            todoDrop={canTakeTodo(n) ? n.id : undefined}
            onClick={(e) => clickRow(e, n)}
            liProps={{
              // middle click: in a new tab, like a browser's link (lib/noteTabs)
              onAuxClick: (e) => {
                if (e.button !== 1 || view.kind === 'trash' || selecting) return
                e.preventDefault()
                openInNewTab(n.id)
              },
              onDragStart: (e) => setDrag(e, { kind: 'note', id: n.id, ids: selected.has(n.id) && selected.size > 1 ? ids : undefined }),
              onDragOver: (e) => {
                if (view.kind === 'folder' && isListDrag(e) && !isFolderDrag(e)) {
                  e.preventDefault()
                  setDropAt(n.id)
                }
              },
              onDragLeave: () => setDropAt(null),
              onDrop: (e) => onDropNote(e, n, i),
            }}
          >
            <div className="note-title" role="gridcell">
              {numbers.has(n.id) && <span className="order-number">{numbers.get(n.id)}</span>}
              {n.pinned && <Pin size={12} className="pin" />} {(n.file || n.book) && <NoteIcon note={n} size={14} className="file-mark" aria-hidden />}{' '}
              {noteReadOnly(n, folderRuleMap).readOnly && <PenOff size={12} className="pin" aria-label="Read only" />}
              {view.kind !== 'trash' && (allRefs[n.id]?.filter(liveRef).length ?? 0) > 0 && (
                <button
                  className="ref-badge"
                  title="References – the notes Ask reads with this one"
                  aria-label={`${allRefs[n.id].filter(liveRef).length} references`}
                  onClick={(e) => (e.stopPropagation(), openRefs(n.id))}
                >
                  <BookOpen size={12} /> {allRefs[n.id].filter(liveRef).length}
                </button>
              )}
              {view.kind !== 'trash' && aiHere.has(n.id) && <NoteAiBadge here={aiHere.get(n.id)!} running={runningAutos.some((a) => a.projectId === aiHere.get(n.id)!.project.projectId)} />}
              <TintText color={n.titleColor ?? n.color}>{n.title || 'New Note'}</TintText>
            </div>
            <div className="note-meta" role="gridcell">
              <span className="note-date">{sort === 'viewed' ? viewedText(viewedAt(views, n.id), Boolean(views[n.id])) : formatDate(n.updatedAt)}</span>{' '}
              {sort === 'folder' && folderName(n) && <span className="note-date">{folderName(n)}</span>}{' '}
              <span className="note-snippet">
                {n.file
                  ? [fileKind(n.file.name, n.file.mime), formatSize(n.file.size), n.snippet && n.snippet !== n.file.name ? n.snippet : ''].filter(Boolean).join(' · ')
                  : n.snippet || 'No additional text'}
              </span>
            </div>
            {selecting ? null : view.kind === 'trash' ? (
              <div className="row-actions" role="gridcell">
                <button onClick={(e) => (e.stopPropagation(), restoreNotes([n.id]))}>
                  <RotateCcw size={14} /> Restore
                </button>
                <button className="danger" onClick={(e) => (e.stopPropagation(), deleteNotesForever([n.id]))}>
                  <Trash2 size={14} /> Delete
                </button>
              </div>
            ) : (
              <span role="gridcell">
              <button
                className={`row-more${menuFor?.id === n.id ? ' open' : ''}`}
                aria-label="Note actions"
                aria-haspopup="menu"
                aria-expanded={menuFor?.id === n.id}
                title="More"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  setMenuFor(menuFor?.id === n.id ? null : { id: n.id, anchor: { current: e.currentTarget } })
                }}
              >
                <MoreHorizontal size={18} />
              </button>
              </span>
            )}
          </NoteRow>
        ))}
        {shown.limit < notes.length && <li ref={shown.sentinel} role="none" className="empty-hint">Loading more notes…</li>}
        {view.kind !== 'due' && view.kind !== 'tasks' && !notes.length && !trashedFolders.length && !subfolders.length && (
          <li className="empty-hint">{view.kind === 'archive' ? (find.trim() ? 'No matches in the archive.' : 'Nothing here. To keep a note or folder out of the way, choose Archive in its ⋯ menu.') : view.kind === 'trash' ? 'Nothing here.' : 'No notes yet.'}</li>
        )}
        {/* a new, empty library: what the server adds, until it's put away (lib/guide) */}
        {firstRun && (
          <li className="guide-slot">
            <Suspense fallback={null}>
              <ServerGuide mode="inline" onSettings={(tab) => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: tab }))} />
            </Suspense>
          </li>
        )}
        {view.kind === 'folder' && notes.length > 0 && (
          <li className="drop-end" aria-hidden onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDropNote(e, notes[notes.length - 1], -1)} />
        )}
      </ul>
      {recentStrip}
      {folderMenu &&
        (() => {
          const b = subfolders.find((x) => x.id === folderMenu.id)
          if (!b) return null
          const act = (f: () => unknown) => () => (setFolderMenu(null), f())
          return (
            <Popover anchorRef={folderMenu.anchor} align="right" onClose={() => setFolderMenu(null)}>
              <div className="menu-label">{b.name}</div>
              <button onClick={act(() => setLook({ kind: 'folder', id: b.id }))} title="Its name, colour and icon">
                <Pencil size={14} /> Edit…
              </button>
              <button onClick={act(() => setLook({ kind: 'new', parentId: b.id }))}>
                <FolderPlus size={14} /> New subfolder
              </button>
              <button onClick={act(() => onMoveFolder(b.id))}>
                <FolderInput size={14} /> Move to…
              </button>
              <button onClick={act(() => void copyFolderLink(b.id, b.name).then(() => showToast('Link copied'), () => showToast('Could not copy the link')))}>
                <Link2 size={14} /> Copy link
              </button>
              {sort === 'manual' && subfolders.length > 1 && <StepItems kind="folders" id={b.id} among={subfolders.map((x) => x.id)} onDone={() => setFolderMenu(null)} />}
              <StudyMenuItem folderId={b.id} onDone={() => setFolderMenu(null)} />
              <OrderMenuItems folder={b} onDone={() => setFolderMenu(null)} />
              <ProjectMenuItems folder={b} onDone={() => setFolderMenu(null)} />
              <FieldsMenuItems folder={b} onDone={() => setFolderMenu(null)} />
              <PackageMenuItem folderId={b.id} onDone={() => setFolderMenu(null)} />
              <ArchiveFolderItem folderId={b.id} onDone={() => setFolderMenu(null)} />
              {b.kind === 'binder' && (
                <button
                  onClick={act(() => {
                    updateFolder(workspaceDoc, b.id, { kind: 'folder' })
                    if (b.parentId) openFolder(b.parentId)
                  })}
                  title="Make it a plain folder, shown with the folders on the left"
                >
                  <Folder size={14} /> Make it a folder
                </button>
              )}
              <button className="danger" onClick={act(() => trashFolderUndoable(b.id))}>
                <Trash2 size={14} /> {b.kind === 'binder' ? 'Delete binder' : 'Delete folder'}
              </button>
            </Popover>
          )
        })()}
      {menuFor &&
        (() => {
          const n = notes.find((x) => x.id === menuFor.id)
          if (!n) return null
          const act = (f: () => unknown) => () => {
            setMenuFor(null)
            void Promise.resolve(f()).catch((e) => alert((e as Error).message))
          }
          return (
            <Popover anchorRef={menuFor.anchor} align="right" onClose={() => setMenuFor(null)}>
              <div className="menu-label">{n.title || 'New Note'}</div>
              {chatOn && (
                <button onClick={act(() => openAskChat({ noteId: n.id, title: n.title }))}>
                  <MessageCircleQuestion size={16} /> Ask about this note
                </button>
              )}
              <button onClick={act(() => openRefs(n.id))}>
                <BookOpen size={16} /> References…
              </button>
              {view.kind === 'folder' && sort === 'manual' && (
                <>
                  <div className="menu-sep" />
                  {/* (pinned ones stay at the top, among themselves; read in order, pins don't count) */}
                  <StepItems kind="notes" id={n.id} among={notes.filter((x) => ordered || x.pinned === n.pinned).map((x) => x.id)} onDone={() => setMenuFor(null)} />
                  {ordered && (
                    <button onClick={act(() => newNoteAfter(n.id))}>
                      <ListPlus size={16} /> New note after this
                    </button>
                  )}
                </>
              )}
              <div className="menu-sep" />
              <button onClick={act(() => openInNewTab(n.id))} title="Keep the open note in its tab and flip between them">
                <PanelTop size={16} /> Open in a new tab
              </button>
              {canOpenBeside() && noteId && noteId !== n.id && (
                <button onClick={act(() => openBeside(n.id))} title="Read one, write in the other">
                  <Columns2 size={16} /> Open side by side
                </button>
              )}
              <div className="menu-sep" />
              <button onClick={act(() => pinNotes([n.id], !n.pinned))}>
                {n.pinned ? <PinOff size={16} /> : <Pin size={16} />} {n.pinned ? 'Unpin' : 'Pin to top'}
              </button>
              <button onClick={act(() => setLook({ kind: 'note', id: n.id }))}>
                <Palette size={16} /> Title colour…
              </button>
              <button onClick={act(() => onMoveNote(n.id))}>
                <FolderInput size={16} /> Move to folder…
              </button>
              <button onClick={act(async () => (await copyNoteLink(n.id, n.title), showToast('Link copied: paste it into a note, or anywhere for its web address')))}>
                <Link2 size={16} /> Copy link
              </button>
              <button onClick={act(async () => onOpen(await duplicateNote(n.id)))}>
                <Copy size={16} /> Duplicate
              </button>
              {n.template ? (
                <>
                <button onClick={act(() => updateNote(workspaceDoc, n.id, { piece: !n.piece }))}>
                  <LayoutTemplate size={16} /> {n.piece ? "✓ " : ""}Piece of text (/)
                </button>
                <button onClick={act(() => updateNote(workspaceDoc, n.id, { template: false, piece: false }))} title="It leaves Templates and goes with your other notes">
                  <LayoutTemplate size={16} /> Turn into a normal note
                </button>
                </>
              ) : (
                <button onClick={act(() => saveAsTemplate(n.id))}>
                  <LayoutTemplate size={16} /> Save as template
                </button>
              )}
              <button
                onClick={act(() => {
                  setSelecting(true)
                  setSelected(new Set([n.id]))
                })}
              >
                <CheckSquare size={16} /> Select notes…
              </button>
              <div className="menu-sep" />
              <ArchiveNoteItem noteId={n.id} onDone={() => setMenuFor(null)} />
              <button className="danger" onClick={act(() => trashNotes([n.id]))}>
                <Trash2 size={16} /> Move to Trash
              </button>
            </Popover>
          )
        })()}
      {selecting && (
        <div className="select-bar">
          <button className="text" onClick={() => setSelected(selected.size === notes.length ? new Set() : new Set(notes.map((n) => n.id)))}>
            {selected.size === notes.length ? 'Select none' : 'Select all'}
          </button>
          <span className="spacer" />
          {view.kind === 'trash' ? (
            <>
              <button disabled={!ids.length} onClick={() => (restoreNotes(ids), stopSelecting())}>
                <RotateCcw size={16} /> Restore
              </button>
              <button
                className="danger"
                disabled={!ids.length}
                onClick={() => {
                  if (!confirm(`Permanently delete ${ids.length} note${ids.length === 1 ? '' : 's'}?`)) return
                  deleteNotesForever(ids)
                  stopSelecting()
                }}
              >
                <Trash2 size={16} /> Delete
              </button>
            </>
          ) : (
            <>
              <button disabled={!ids.length} onClick={() => (onMoveNotes(ids), stopSelecting())} title="Move to a folder">
                <FolderInput size={16} /> Move
              </button>
              <button
                disabled={!ids.length}
                onClick={() => {
                  const allPinned = ids.every((id) => notes.find((n) => n.id === id)?.pinned)
                  pinNotes(ids, !allPinned)
                }}
              >
                <Pin size={16} /> {ids.length && ids.every((id) => notes.find((n) => n.id === id)?.pinned) ? 'Unpin' : 'Pin'}
              </button>
              <button
                disabled={!ids.length}
                onClick={() => {
                  const tag = prompt('Add a tag to the selected notes', '')
                  if (tag) void tagNotes(ids, tag)
                }}
              >
                <Hash size={16} /> Tag
              </button>
              <button disabled={!ids.length} onClick={() => void Promise.all(ids.map(duplicateNote)).then(stopSelecting, (e: Error) => showToast(e.message))} title="Make a copy of each">
                <Copy size={16} /> Duplicate
              </button>
              {inArchive ? (
                <button
                  disabled={!ids.length}
                  // (one in an archived folder can't come out by itself: choose where they go)
                  onClick={() => (notes.some((n) => selected.has(n.id) && folderArchived(n.folderId, folderRuleMap)) ? askWhereTo({ kind: 'notes', ids }) : takeOutNotes(ids), stopSelecting())}
                  title="Take out of the archive"
                >
                  <ArchiveRestore size={16} /> Take out
                </button>
              ) : (
                <button disabled={!ids.length} onClick={() => (archiveNotes(ids), stopSelecting())} title="Keep them, out of the way">
                  <Archive size={16} /> Archive
                </button>
              )}
              <button className="danger" disabled={!ids.length} onClick={() => (trashNotes(ids), stopSelecting())}>
                <Trash2 size={16} /> Delete
              </button>
            </>
          )}
        </div>
      )}
      {look && <LookDialog target={look} onClose={() => setLook(null)} />}
      {webImport && (
        <Suspense fallback={null}>
          <WebImportDialog folderId={view.kind === 'folder' ? view.folderId : null} onClose={() => setWebImport(false)} onOpen={onOpen} />
        </Suspense>
      )}
    </section>
  )
}

/**
 * On a note in the list: a spinner while an AI works on one of its to-dos (so you can see where it is working), and how
 * many of them wait for AI. Tapped while an automation runs for its project: its terminal in the Workspace.
 */
function NoteAiBadge({ here, running }: { here: NoteWork; running: boolean }) {
  const title = [here.busy && `AI working here (${here.project.name})`, here.ready > 0 && `${here.ready} to-do${here.ready === 1 ? '' : 's'} waiting for AI`].filter(Boolean).join(' · ')
  const watch = here.busy && running
  return (
    <span
      role="img"
      className={`project-work${here.busy ? ' busy' : ''}${watch ? ' watch' : ''}`}
      title={watch ? `${title}. Tap to watch it.` : title}
      aria-label={title}
      onClick={
        watch
          ? (e) => {
              e.stopPropagation()
              watchAutomation({ name: here.project.name, projectId: here.project.projectId })
            }
          : undefined
      }
    >
      {here.busy && <Loader2 size={12} className="spin" />}
      {here.ready > 0 && (
        <>
          <ListTodo size={12} />
          {here.ready}
        </>
      )}
    </span>
  )
}
