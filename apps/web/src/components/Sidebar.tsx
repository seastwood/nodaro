import { type ReactNode, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { row } from '../lib/keyboardNav'
import { keyboardPlaced } from '../lib/keyboardGlide'
import type { LookTarget } from './LookDialog'
import { FolderGlyph, TintIcon, TintText, WORKSPACE_COLOR, folderColor } from '../lib/folderLook'
import { Popover } from './Popover'
import { SortChoices } from './SortChoices'
import { ErrorBoundary } from './ErrorBoundary'
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  Inbox,
  MoreHorizontal,
  Search,
  FolderMinus,
  PanelLeftClose,
  Settings as SettingsIcon,
  FolderCode,
  Trash2,
  Hash,
  LayoutTemplate,
  CalendarDays,
  ListChecks,
  SearchCheck,
  CloudDownload,
  Command as CommandIcon,
  Activity,
  Loader2,
  MessagesSquare,
  X,
  Lock,
  LockOpen,
  ShieldCheck,
  SearchX,
  Users,
  PenOff,
  Palette,
  Pin,
  Bot,
  ListTodo,
  SquareKanban,
  Layers,
  FolderSearch,
  LibraryBig,
  Highlighter,
  type LucideIcon,
} from 'lucide-react'
import {
  buildTree,
  panelFolder,
  createFolder,
  getSettings,
  moveNote,
  orderedBy,
  updateFolder,
  type FolderData,
  type SortMode,
  type TreeNode,
  daysUntil,
  effectiveFolderId,
} from '@nodaro/core'
import { useWorkspace, workspaceDoc } from '../lib/workspace'
import { isKeptOffline, setKeepOffline, useOffline } from '../lib/offline'
import { copyFolderLink } from '../lib/copyNoteLink'
import { showToast } from '../lib/toast'
import { archiveFolder, archiveNotes, moveFolderTo, moveNotes, trashFolderUndoable, trashNotes } from '../lib/noteActions'
import { SyncBadge } from './SyncBadge'
import { useStore } from '../lib/store'
import { showBooks } from '../lib/booksPage'
import { showLibrary, useHasLibrary } from '../lib/libraryPage'
import { showMarks, useMarkCount } from '../lib/marksPage'
import { PINNED_KEY, SMART_KEY, TAGS_KEY, folds, isFolded, openFolder, setFolded } from '../lib/folderFold'
import { busyNotes, type ProjectWork, useJobs, useProjectWork, useRunningAutomations, workLabel } from '../lib/jobs'
import { isSyncConfigured } from '../lib/settings'
import { openWorkspace, watchAutomation } from '../lib/terminal'
import { useFeature } from '../lib/features'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { SHOW_AI_QUEUE, useWaitingOnYou } from '../lib/aiQueue'
import { INSECURE, lockFolder, useFolderAccess } from '../lib/folderLock'
import { setSearchFolders, toggleSearchFolder, useSearchScope } from '../lib/searchScope'
import { useSavedSearches } from '../lib/searchHistory'
import type { PasswordMode } from './PasswordDialog'
import { later } from '../lib/later'
import { openBoard } from '../lib/board'
import { FieldsMenuItems } from './FieldsMenuItems'
import { OrderMenuItems, StepItems } from './OrderMenuItems'
import { StudyMenuItem } from './StudyMenuItem'
import { PackageMenuItem } from './PackageMenuItem'
import { ArchiveFolderItem } from './ArchiveMenuItem'
import { openStudy, useDueCards } from '../lib/studyCount'
import { askChat, browseChats, closeAskChat, openAskChat } from '../lib/askChat'
import { useUnreadChats } from '../lib/chatList'
import { checkForUpdates } from '../lib/webImport'
import { refreshShares, useShares } from '../lib/shares'
import { aiAccessTo, refreshAiApps, useAiApps, type FolderAccess } from '../lib/aiApps'
import type { SettingsTab } from './settingsTabs'
import { setFolderReadOnly } from '../lib/readOnly'
import { Wordmark } from './Wordmark'
import { canEncrypt, folderRules } from '@nodaro/core'

const LookDialog = later(() => import('./LookDialog').then((m) => m.LookDialog))
const PasswordDialog = later(() => import('./PasswordDialog').then((m) => m.PasswordDialog))
const SearchResults = later(() => import('./SearchResults').then((m) => m.SearchResults))
const SearchSuggestions = later(() => import('./SearchResults').then((m) => m.SearchSuggestions))
const ShareWithDialog = lazy(() => import('./ShareWithDialog').then((m) => ({ default: m.ShareWithDialog })))

export type View =
  | { kind: 'all' }
  /** notes in no folder */
  | { kind: 'unfiled' }
  | { kind: 'trash' }
  /** what's in the archive (core/archive.ts) */
  | { kind: 'archive' }
  | { kind: 'folder'; folderId: string }
  | { kind: 'tag'; tag: string }
  | { kind: 'templates' }
  | { kind: 'due' }
  | { kind: 'tasks' }
  | { kind: 'jobs' }

interface Props {
  /** one screen at a time: the bottom bar has the main places, so they stay rows in the list */
  phone?: boolean
  /** shown floating over the notes list (medium screens) */
  overlay?: boolean
  /** hide the folders panel */
  onClose?: () => void
  view: View
  onView: (v: View) => void
  /** Settings, at a page of it */
  onSettings: (tab?: SettingsTab) => void
  /** open the ⌘K command window */
  onCommands?: () => void
  onMoveFolder: (folderId: string) => void
  /** the search text: while there is some, matching notes show here instead of the folders */
  search: string
  onSearch: (query: string) => void
  /** a search result was tapped */
  onOpenResult: (noteId: string, findText?: string) => void
  activeNoteId: string | null
}

export { SORT_LABELS } from './SortChoices'

const ProjectActions = lazy(() => import('./ProjectMenuItems').then((m) => ({ default: m.ProjectMenuItems })))

export function ProjectMenuItems(props: React.ComponentProps<typeof ProjectActions>) {
  return <Suspense fallback={null}><ProjectActions {...props} /></Suspense>
}

const DND_TYPE = 'application/x-nodaro'
const FOLDER_DND_TYPE = 'application/x-nodaro-folder'

export const isListDrag = (e: React.DragEvent) => e.dataTransfer.types.includes(DND_TYPE)
export const isFolderDrag = (e: React.DragEvent) => e.dataTransfer.types.includes(FOLDER_DND_TYPE)

export interface DragPayload {
  kind: 'folder' | 'note'
  id: string
  /** several selected notes dragged together */
  ids?: string[]
}

export function setDrag(e: React.DragEvent, p: DragPayload) {
  e.dataTransfer.setData(DND_TYPE, JSON.stringify(p))
  if (p.kind === 'folder') e.dataTransfer.setData(FOLDER_DND_TYPE, p.id)
  e.dataTransfer.effectAllowed = 'move'
}

export function getDrag(e: React.DragEvent): DragPayload | null {
  try {
    return JSON.parse(e.dataTransfer.getData(DND_TYPE)) as DragPayload
  } catch {
    return null
  }
}

/** tags shown before "Show all" */
const TOP_TAGS = 5

/** A quick, smooth scroll (a quarter of a second, easing out) – quicker than the browser's own. */
function scrollSmoothly(el: HTMLElement, to: number, ms = 260) {
  const from = el.scrollTop
  if (Math.abs(to - from) < 2) return
  const start = performance.now()
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ms)
    el.scrollTop = from + (to - from) * (1 - Math.pow(1 - t, 3))
    if (t < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

export function Sidebar({ phone = false, overlay, onClose, view, onView, onSettings, onCommands, onMoveFolder, search, onSearch, onOpenResult, activeNoteId }: Props) {
  // Settings › General › Features
  const wsOn = useFeature('workspace')
  const chatOn = useFeature('chat')
  const dailyOn = useFeature('daily')
  const cards = useDueCards()
  // saved searches shown here (pin them in the search suggestions)
  const smart = useSavedSearches().filter((s) => s.pinned)
  const ws = useWorkspace()
  // pinned notes, wherever they are: one tap away
  const pinnedNotes = useMemo(
    () => ws.notes.filter((n) => n.pinned && !n.trashedAt && !n.template).sort((a, b) => (a.title || 'Untitled').localeCompare(b.title || 'Untitled')).slice(0, 12),
    [ws.notes],
  )
  // the folders search looks in (chosen with "Search in this folder…" or the filter): shown before you type
  const scope = useSearchScope()
  const scopeName = (id: string) => (id === 'none' ? 'Not in a folder' : (ws.folders.find((f) => f.id === id)?.name ?? 'Folder'))
  const scopeLabel = scope.length === 1 ? `Search in ${scopeName(scope[0])}` : scope.length ? `Search in ${scope.length} folders` : 'Search everything'
  const tree = useMemo(() => buildTree(ws.activeFolders, ws.rootSort, ws.rootSortReverse, false), [ws.activeFolders, ws.rootSort, ws.rootSortReverse])
  const saved = useStore(folds, (s) => s.saved)
  const searchBox = useRef<HTMLTextAreaElement>(null)
  /** the search box has the cursor: show saved and recent searches under it */
  const [searchFocus, setSearchFocus] = useState(false)
  // the box grows with a long search (a question), up to a few lines
  useLayoutEffect(() => {
    const el = searchBox.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [search])
  const [renaming, setRenaming] = useState<string | null>(null)
  const access = useFolderAccess()
  /** asking for a folder's password */
  const [pw, setPw] = useState<{ folderId: string; mode: PasswordMode; then?: () => void } | null>(null)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  // folders shared with others (marked, and shared from the folder's menu)
  const [sharing, setSharing] = useState<string | null>(null)
  const chatsOpen = useStore(askChat, (s) => s.browsing)
  // read-only folders: set on it, or on a folder it's in
  const readOnlyBy = useMemo(() => {
    const rules = folderRules(ws.folders)
    return (id: string) => rules.get(id)?.readOnlyBy ?? null
  }, [ws.folders])
  const sharePools = useShares((s) => s.pools)
  const sharePeople = useShares((s) => s.people)
  // a folder in a pool that someone's in: who sees it
  const sharedWith = useMemo(() => {
    const by = new Map<string, string[]>()
    for (const p of sharePools)
      for (const i of p.items)
        if (i.kind === 'folder')
          for (const m of p.members) {
            const who = sharePeople.find((x) => x.id === m)?.name
            if (who && !by.get(i.id)?.includes(who)) by.set(i.id, [...(by.get(i.id) ?? []), who])
          }
    return by
  }, [sharePools, sharePeople])
  useEffect(() => void refreshShares(), [])
  const aiApps = useAiApps()
  useEffect(() => void refreshAiApps(), [])
  const aiAccess = useMemo(() => {
    const m = new Map<string, FolderAccess[]>()
    if (aiApps.some((a) => !a.revokedAt)) for (const f of ws.folders) m.set(f.id, aiAccessTo(f.id, ws.folders, aiApps))
    return m
  }, [ws.folders, aiApps])
  // workspace projects' AI work, on their notes folders: running, and how many to-dos wait for AI
  const projectWork = useProjectWork()
  const runningNow = useRunningAutomations()
  const workByFolder = useMemo(() => {
    const m = new Map<string, (typeof projectWork)[number]>()
    for (const w of projectWork) if (w.folderId && (w.ready || w.working || w.running)) m.set(w.folderId, w)
    return m
  }, [projectWork])
  const offlineFolders = useOffline((s) => s.folders)
  const offlineProgress = useOffline((s) => s.progress)
  const menuAnchor = useRef<HTMLElement | null>(null)
  const openMenu = (id: string, el: HTMLElement) => {
    menuAnchor.current = el
    setMenuFor(menuFor === id ? null : id)
  }
  const [dropHint, setDropHint] = useState<{ id: string; where: 'before' | 'inside' | 'after' } | null>(null)

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    // a binder's notes count for the folder it's in (binders aren't in this panel)
    for (const n of ws.notes) {
      const f = !n.trashedAt && n.folderId ? panelFolder(ws.folders, n.folderId) : null
      if (f) c[f] = (c[f] ?? 0) + 1
    }
    return c
  }, [ws.notes, ws.folders])
  const liveCount = ws.notes.filter((n) => !n.trashedAt && !n.template).length
  const liveFolderIds = new Set(ws.folders.filter((f) => !f.trashedAt).map((f) => f.id))
  const unfiledCount = ws.notes.filter((n) => !n.trashedAt && !n.template && !effectiveFolderId(n, liveFolderIds)).length
  const templateCount = ws.notes.filter((n) => !n.trashedAt && n.template).length
  // open due items, and how many are due today or overdue
  const dueOpen = ws.notes.filter((n) => !n.trashedAt && !n.template).flatMap((n) => n.due.filter((d) => !d.done))
  const dueNow = dueOpen.filter((d) => daysUntil(d.date) <= 0).length
  const inArchive = view.kind === 'archive' || (view.kind === 'folder' && ws.archivedFolderIds.has(view.folderId))
  const trashCount = ws.notes.filter((n) => n.trashedAt).length
  // #tags used in notes, with how many notes use each
  const tags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of ws.notes) if (!n.trashedAt && !n.template) for (const t of n.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
    return [...counts].sort((a, b) => a[0].localeCompare(b[0]))
  }, [ws.notes])
  const tagsFolded = isFolded(saved, TAGS_KEY)
  /** the folder "Ask this folder…" is open for */
  /** this folder holds pages imported from the web (they can be checked for updates) */
  const hasSource = (folderId: string) => ws.notes.some((n) => n.source && !n.trashedAt && n.folderId === folderId)
  const [allTags, setAllTags] = useState(false)
  // the most-used few (and the one being looked at), in A–Z order
  const shownTags = useMemo(() => {
    if (allTags || tags.length <= TOP_TAGS) return tags
    const top = new Set([...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP_TAGS).map(([t]) => t))
    if (view.kind === 'tag') top.add(view.tag)
    return tags.filter(([t]) => top.has(t))
  }, [tags, allTags, view])

  // what you're looking at, in view – a folder (or the folder it's in, when that's folded), All
  // Notes, Tasks… – when it changes (a quick, smooth scroll), or when the folders show again (back
  // on a phone: straight there, the panel is sliding in)
  const folderList = useRef<HTMLElement>(null)
  const viewKey = view.kind === 'folder' ? `folder:${view.folderId}` : view.kind === 'tag' ? `tag:${view.tag}` : view.kind
  const searching = Boolean(search.trim())
  const shownOnce = useRef(false)
  useLayoutEffect(() => {
    const list = folderList.current
    if (!list) return
    // in a low panel the buttons scroll along with the folders (sidebar.css)
    const whole = getComputedStyle(list).overflowY === 'visible' ? list.closest<HTMLElement>('.side-nav') : null
    const box = whole ?? list
    let row: HTMLElement | null = null
    if (view.kind === 'folder') {
      const byId = new Map(ws.folders.map((f) => [f.id, f]))
      for (let id: string | null = view.folderId, n = 0; id && !row && n < 50; id = byId.get(id)?.parentId ?? null, n++)
        row = list.querySelector<HTMLElement>(`[data-folder="${CSS.escape(id)}"]`)
    } else row = box.querySelector<HTMLElement>('.side-place.active, .folder-row.active:not(.pinned-note)')
    const smooth = shownOnce.current
    shownOnce.current = true
    if (!row) return
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    // already in view: left where it is
    if (top >= box.scrollTop && top + row.offsetHeight <= box.scrollTop + box.clientHeight) return
    const to = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, top - box.clientHeight / 3))
    if (smooth) scrollSmoothly(box, to)
    else box.scrollTop = to
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, searching, ws.loaded])

  const toggle = (id: string) => setFolded(id, !isFolded(saved, id))

  /** the folder whose name, colour and icon are being edited */
  const [look, setLook] = useState<LookTarget | null>(null)

  const newFolder = (parentId: string | null) => {
    const id = createFolder(workspaceDoc, { name: 'New Folder', parentId })
    if (parentId) openFolder(parentId)
    setRenaming(id)
  }

  const onDrop = (e: React.DragEvent, node: TreeNode, where: 'before' | 'inside' | 'after', siblings: TreeNode[]) => {
    e.preventDefault()
    setDropHint(null)
    const p = getDrag(e)
    if (!p) return
    if (p.kind === 'note') return moveNotes(p.ids ?? [p.id], node.folder.id)
    if (p.kind !== 'folder' || p.id === node.folder.id) return
    if (where === 'inside') return void (moveFolderTo(p.id, node.folder.id) && openFolder(node.folder.id))
    // reorder among siblings: switch the parent to manual sort
    const parentId = node.folder.parentId
    const others = siblings.filter((s) => s.folder.id !== p.id)
    const idx = others.findIndex((s) => s.folder.id === node.folder.id) + (where === 'after' ? 1 : 0)
    if (!moveFolderTo(p.id, parentId, idx)) return
    if (parentId) updateFolder(workspaceDoc, parentId, { sort: 'manual' })
    else getSettings(workspaceDoc).set('rootSort', 'manual')
  }

  /** the folders beside this one are in the order they were put in (not A–Z…) */
  const inOwnOrder = (f: FolderData) => {
    const parent = f.parentId ? ws.folders.find((x) => x.id === f.parentId && !x.trashedAt) : null
    return parent ? parent.sort === 'manual' || Boolean(orderedBy(ws.folders, parent.id)) : ws.rootSort === 'manual'
  }
  /** a folder's row, for a screen reader: its name, and what its little marks say */
  const folderSays = (f: FolderData, locked: unknown) => {
    const work = workByFolder.get(f.id)
    const n = counts[f.id] ?? 0
    return [
      f.name,
      locked ? 'locked' : n ? `${n} note${n === 1 ? '' : 's'}` : '',
      f.lock && !locked && 'unlocked',
      f.id === ws.workspaceFolder && 'the Workspace folder',
      offlineFolders.includes(f.id) && 'kept offline',
      f.readOnly && 'read only',
      sharedWith.has(f.id) && `shared with ${sharedWith.get(f.id)!.join(', ')}`,
      aiAccess.get(f.id)?.some((x) => x.direct) && 'AI apps can read it',
      work && workLabel(work, runningNow),
      f.noSearch && 'left out of search',
    ]
      .filter(Boolean)
      .join(', ')
  }

  const renderNodes = (nodes: TreeNode[], depth: number) =>
    nodes.map((node) => {
      const f = node.folder
      const locked = access.lockedFolder(f.id)
      const owner = access.lockOwner(f.id)
      // a locked folder shows no subfolders until it's unlocked
      const open = !isFolded(saved, f.id) && !locked
      // a binder open in the notes list: the folder it's in
      const active = view.kind === 'folder' && panelFolder(ws.folders, view.folderId) === f.id
      const tint = folderColor(f, ws.workspaceFolder)
      const hint = dropHint?.id === f.id ? dropHint.where : null
      return (
        <li key={f.id} role="none">
          <div
            {...row('folder', { role: 'treeitem', label: folderSays(f, locked), level: depth + 1, open: node.children.length && !locked ? open : undefined })}
            aria-current={active || undefined}
            className={`folder-row${active ? ' active' : ''}${hint ? ` drop-${hint}` : ''}${renaming === f.id ? ' renaming' : ''}`}
            data-folder={f.id}
            style={{ paddingLeft: 8 + depth * 16 }}
            draggable={renaming !== f.id}
            onDragStart={(e) => setDrag(e, { kind: 'folder', id: f.id })}
            onDragOver={(e) => {
              e.preventDefault()
              const r = e.currentTarget.getBoundingClientRect()
              const y = (e.clientY - r.top) / r.height
              setDropHint({ id: f.id, where: y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside' })
            }}
            onDragLeave={() => setDropHint(null)}
            onDrop={(e) => onDrop(e, node, hint ?? 'inside', nodes)}
            onClick={() =>
              locked && owner
                ? setPw({ folderId: owner, mode: 'unlock', then: () => onView({ kind: 'folder', folderId: f.id }) })
                : onView({ kind: 'folder', folderId: f.id })
            }
          >
            <button
              className="twisty"
              onClick={(e) => {
                e.stopPropagation()
                toggle(f.id)
              }}
              style={{ visibility: node.children.length && !locked ? 'visible' : 'hidden' }}
              aria-label={open ? 'Collapse' : 'Expand'}
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            {f.lock ? (
              locked ? (
                <TintIcon icon={Lock} color={tint} size={16} className="folder-icon" aria-label={f.lock.seal && !f.lock.seal.off ? 'Locked and encrypted' : 'Locked'} />
              ) : (
                <TintIcon icon={LockOpen} color={tint} size={16} className="folder-icon" aria-label="Unlocked" />
              )
            ) : (
              <FolderGlyph folder={f} className="folder-icon" />
            )}
            {renaming === f.id ? (
              <input
                className="rename"
                autoFocus
                defaultValue={f.name}
                onClick={(e) => e.stopPropagation()}
                onFocus={(e) => {
                  e.target.select()
                  if (keyboardPlaced()) return
                  // a new folder can land anywhere in the list: bring its name into view,
                  // and again once the keyboard has opened (it takes up the bottom half)
                  const el = e.target
                  const show = () => el.isConnected && el.scrollIntoView({ block: 'center', behavior: 'smooth' })
                  show()
                  setTimeout(show, 350)
                }}
                onBlur={(e) => {
                  updateFolder(workspaceDoc, f.id, { name: e.target.value.trim() || 'Untitled folder' })
                  setRenaming(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  if (e.key === 'Escape') setRenaming(null)
                }}
              />
            ) : (
              <span className="folder-name" onDoubleClick={() => setRenaming(f.id)}>
                <TintText color={tint}>{f.name}</TintText>
              </span>
            )}
            {f.id === ws.workspaceFolder && (
              <span className="folder-flag" title="The Workspace folder: your projects’ notes go here. Safe to rename.">
                <FolderCode size={13} />
              </span>
            )}
            {offlineFolders.includes(f.id) && (
              <span className={`offline-mark${offlineProgress ? ' busy' : ''}`} title={offlineProgress ? `Downloading for offline: ${offlineProgress.done} of ${offlineProgress.total}` : 'Kept offline on this device'}>
                <CloudDownload size={13} />
              </span>
            )}
            {isSyncConfigured() && !locked && f.project && !f.project.off && (
              <button className="folder-flag project" title="A project – open its board" aria-label={`Board of ${f.name}`} onClick={(e) => (e.stopPropagation(), openBoard({ folderId: f.id }))}>
                <SquareKanban size={14} />
              </button>
            )}
            {f.readOnly && (
              <span className="folder-flag" title="Read only – its notes (and its subfolders’) can’t be changed by accident">
                <PenOff size={13} />
              </span>
            )}
            {sharedWith.has(f.id) && (
              <span className="folder-flag shared" title={`Shared with ${sharedWith.get(f.id)!.join(', ')}`}>
                <Users size={13} />
              </span>
            )}
            {aiAccess.get(f.id)?.some((x) => x.direct) && (
              <span className="folder-flag ai" title={`AI apps can read it: ${aiAccess.get(f.id)!.map((x) => x.app.name).join(', ')}`}>
                <Bot size={13} />
              </span>
            )}
            {workByFolder.has(f.id) && <ProjectWorkBadge w={workByFolder.get(f.id)!} />}
            {f.noSearch && (
              <span className="folder-flag" title="Left out of search">
                <SearchX size={13} />
              </span>
            )}
            <span className="count">{locked ? '' : (counts[f.id] ?? '')}</span>
            <button
              className="row-menu"
              aria-label="Folder actions"
              aria-haspopup="menu"
              aria-expanded={menuFor === f.id}
              onClick={(e) => {
                e.stopPropagation()
                openMenu(f.id, e.currentTarget)
              }}
            >
              <MoreHorizontal size={16} />
            </button>
            {menuFor === f.id && (
              <Popover anchorRef={menuAnchor} align="right" onClose={() => setMenuFor(null)}>
                {locked && owner ? (
                  <button onClick={() => (setMenuFor(null), setPw({ folderId: owner, mode: 'unlock' }))}>
                    <Lock size={14} /> Unlock…
                  </button>
                ) : (
                  <>
                <button onClick={() => newFolder(f.id)}>New subfolder</button>
                <button
                  title="A binder keeps notes together in the notes list, without adding to the folders here"
                  onClick={() => {
                    setMenuFor(null)
                    const name = window.prompt('Name the binder', 'New Binder')?.trim()
                    if (name) onView({ kind: 'folder', folderId: createFolder(workspaceDoc, { name, parentId: f.id, kind: 'binder' }) })
                  }}
                >
                  New binder
                </button>
                <button onClick={() => setRenaming(f.id)}>Rename</button>
                <button onClick={() => (setMenuFor(null), setLook({ kind: 'folder', id: f.id }))}>
                  <Palette size={14} /> Colour and icon…
                </button>
                <button onClick={() => onMoveFolder(f.id)}>Move to…</button>
                <button onClick={() => {
                  setMenuFor(null)
                  void copyFolderLink(f.id, f.name).then(() => showToast('Link copied'), () => showToast('Could not copy the link'))
                }}>Copy link</button>
                {inOwnOrder(f) && nodes.length > 1 && <StepItems kind="folders" id={f.id} among={nodes.map((n) => n.folder.id)} onDone={() => setMenuFor(null)} />}
                {f.parentId && (
                  <button
                    title="Keep it in its folder’s notes list instead of here: one row that opens in place"
                    onClick={() => (setMenuFor(null), updateFolder(workspaceDoc, f.id, { kind: 'binder' }))}
                  >
                    Make it a binder
                  </button>
                )}
                {isKeptOffline(f.id) !== 'parent' && (
                  <button
                    className={offlineFolders.includes(f.id) ? 'checked' : ''}
                    title="Download every picture, recording and file in this folder to this device, so they open without a connection"
                    onClick={() => {
                      setKeepOffline(f.id, !offlineFolders.includes(f.id))
                      setMenuFor(null)
                    }}
                  >
                    Keep offline on this device
                  </button>
                )}
                {!orderedBy(ws.folders, f.id) && (
                  <>
                    <div className="menu-label">Sort subfolders &amp; notes by</div>
                    <SortChoices sort={f.sort} reverse={f.sortReverse} onChange={(sort, sortReverse) => updateFolder(workspaceDoc, f.id, { sort, sortReverse })} />
                  </>
                )}
                <div className="menu-sep" />
                <button
                  onClick={() => {
                    setMenuFor(null)
                    setSearchFolders([f.id])
                    searchBox.current?.focus()
                  }}
                >
                  Search in this folder…
                </button>
                {chatOn && (
                  <button onClick={() => (setMenuFor(null), openAskChat({ folderId: f.id, title: f.name }))} title="A question answered from this folder’s notes (and its subfolders’) – even if it’s left out of search">
                    Ask this folder…
                  </button>
                )}
                <StudyMenuItem folderId={f.id} onDone={() => setMenuFor(null)} />
                <OrderMenuItems folder={f} onDone={() => setMenuFor(null)} />
                <ProjectMenuItems folder={f} onDone={() => setMenuFor(null)} />
                <FieldsMenuItems folder={f} onDone={() => setMenuFor(null)} />
                <PackageMenuItem folderId={f.id} onDone={() => setMenuFor(null)} />
                {isSyncConfigured() && !owner && (
                  <button onClick={() => (setMenuFor(null), setSharing(f.id))} title="A read-only link to everything in this folder, for someone you choose">
                    <Users size={14} /> {sharedWith.has(f.id) ? 'Sharing…' : 'Share with…'}
                  </button>
                )}
                {isSyncConfigured() && !owner && (aiAccess.get(f.id)?.length ?? 0) > 0 && (
                  <>
                    <div className="menu-sep" />
                    <div className="menu-label">AI apps that can read it</div>
                    {aiAccess.get(f.id)!.map((x) => (
                      <div key={x.app.id} className="menu-ai-app" title={x.app.tasks ? 'It can also work on to-dos marked Ready for AI' : 'It can only read'}>
                        <Bot size={14} />
                        <span>
                          {x.app.name}
                          <small>
                            {x.via === 'this folder' ? 'shared here' : x.via} · {x.app.tasks ? 'works on tasks' : 'read only'}
                          </small>
                        </span>
                      </div>
                    ))}
                    <button onClick={() => (setMenuFor(null), onSettings('ai'))}>
                      <Bot size={14} /> Change AI access…
                    </button>
                    <div className="menu-sep" />
                  </>
                )}
                {hasSource(f.id) && (
                  <button
                    onClick={() => {
                      setMenuFor(null)
                      void checkForUpdates({ folderId: f.id })
                    }}
                    title="Fetch its imported web pages again and bring the changed ones up to date"
                  >
                    Check for updates
                  </button>
                )}
                {readOnlyBy(f.id) && readOnlyBy(f.id) !== f.id ? (
                  <button disabled title="A folder it’s in is read only">
                    <PenOff size={14} /> Read only (like “{ws.folders.find((x) => x.id === readOnlyBy(f.id))?.name ?? 'its folder'}”)
                  </button>
                ) : (
                  <button
                    className={f.readOnly ? 'checked' : ''}
                    title="Its notes (and its subfolders’) open read only, so nothing in them changes by accident – a note can still be made editable on its own"
                    onClick={() => (setMenuFor(null), setFolderReadOnly(f.id, !f.readOnly))}
                  >
                    <PenOff size={14} /> Read only
                  </button>
                )}
                <button
                  className={f.noSearch ? 'checked' : ''}
                  title="Its notes (and its subfolders’) don’t show up in search or “Ask your notes” – unless you search this folder on purpose"
                  onClick={() => updateFolder(workspaceDoc, f.id, { noSearch: !f.noSearch })}
                >
                  Leave out of search
                </button>
                {f.lock ? (
                  <>
                    <button onClick={() => (setMenuFor(null), lockFolder(f.id))}>
                      <Lock size={14} /> Lock now
                    </button>
                    <button onClick={() => (setMenuFor(null), setPw({ folderId: f.id, mode: 'change' }))}>Change password…</button>
                    {f.lock.seal && !f.lock.seal.off ? (
                      <button onClick={() => (setMenuFor(null), setPw({ folderId: f.id, mode: 'decrypt' }))}>Stop encrypting…</button>
                    ) : (
                      <button
                        title={canEncrypt() ? 'Encrypt its notes on your devices: your server only keeps what it can’t read' : INSECURE}
                        disabled={!canEncrypt()}
                        onClick={() => (setMenuFor(null), setPw({ folderId: f.id, mode: 'encrypt' }))}
                      >
                        <ShieldCheck size={14} /> Encrypt its notes…
                      </button>
                    )}
                    <button onClick={() => (setMenuFor(null), setPw({ folderId: f.id, mode: 'remove' }))}>Remove password…</button>
                  </>
                ) : (
                  !owner && (
                    <button onClick={() => (setMenuFor(null), setPw({ folderId: f.id, mode: 'set' }))}>
                      <Lock size={14} /> Lock with password…
                    </button>
                  )
                )}
                <ArchiveFolderItem folderId={f.id} onDone={() => setMenuFor(null)} />
                <button className="danger" onClick={() => trashFolderUndoable(f.id)}>
                  Delete folder
                </button>
                  </>
                )}
              </Popover>
            )}
          </div>
          {open && node.children.length > 0 && <ul role="group">{renderNodes(node.children, depth + 1)}</ul>}
        </li>
      )
    })

  const unfiled = (unfiledCount > 0 || view.kind === 'unfiled') && (
    <div {...row()} aria-current={view.kind === 'unfiled' || undefined} className={`folder-row special${view.kind === 'unfiled' ? ' active' : ''}`} onClick={() => onView({ kind: 'unfiled' })} title="Notes that aren’t in any folder">
      <FolderMinus size={16} /> <span className="folder-name">Not in a folder</span>
      <span className="count">{unfiledCount}</span>
    </div>
  )
  const synced = isSyncConfigured()
  const allNotes = (
    <Place icon={<Inbox size={16} />} name="All Notes" active={view.kind === 'all'} onClick={() => onView({ kind: 'all' })} title={`${liveCount} note${liveCount === 1 ? '' : 's'}`}>
      <span className="count total">{liveCount}</span>
    </Place>
  )
  const calendar: ExtraPlace = {
    id: 'calendar',
    icon: CalendarDays,
    name: 'Calendar',
    active: view.kind === 'due' || Boolean(dailyOn && activeNoteId && ws.openNotes.find((n) => n.id === activeNoteId)?.daily),
    onClick: () => onView({ kind: 'due' }),
    title: dailyOn ? 'Every day: what’s due, and each day’s note – today’s at the top' : 'Every day and what’s due on it',
    count: dueNow || dueOpen.length,
    waiting: dueNow ? `${dueNow} due today or overdue` : undefined,
    urgent: dueNow > 0,
  }
  const tasks = synced && (
    <Place icon={<ListChecks size={16} />} name="Tasks" active={view.kind === 'tasks'} onClick={() => onView({ kind: 'tasks' })} title="Every checklist item in every note">
      <WaitingOnYou />
    </Place>
  )
  // once a note has some: opens a session over every deck
  const flashcards: ExtraPlace | false = cards.decks && {
    id: 'flashcards',
    icon: Layers,
    name: 'Flash cards',
    onClick: () => openStudy(),
    title: cards.due ? `Study the ${cards.due} card${cards.due === 1 ? '' : 's'} due, from every note` : 'Flash cards from every note: none are due',
    count: cards.due,
    waiting: cards.due ? `${cards.due} flash card${cards.due === 1 ? '' : 's'} to study` : undefined,
  }
  const bookCount = useMemo(() => ws.notes.reduce((n, x) => n + (x.trashedAt || x.template ? 0 : x.books.length), 0), [ws.notes])
  const books: ExtraPlace = {
    id: 'books',
    icon: LibraryBig,
    name: 'Books',
    onClick: showBooks,
    title: bookCount ? `Your ${bookCount} book${bookCount === 1 ? '' : 's'}, with their covers and how far you are` : 'Your books: import some to read them here',
    count: bookCount,
  }
  // once there are some: every highlight and saved word
  const markCount = useMarkCount()
  const marks: ExtraPlace | false = markCount > 0 && {
    id: 'highlights',
    icon: Highlighter,
    name: 'Highlights',
    onClick: () => showMarks(),
    title: 'What you highlighted, and the words you saved, in every note and book',
    count: markCount,
  }
  // a big folder on the server, once it has one
  const hasLibrary = useHasLibrary()
  const library: ExtraPlace | false = synced && hasLibrary && {
    id: 'library',
    icon: FolderSearch,
    name: 'File library',
    onClick: showLibrary,
    title: 'Search the files in the big folder on your server',
    count: 0,
  }
  const jobs = synced && <JobsPlace active={view.kind === 'jobs'} onClick={() => onView({ kind: 'jobs' })} />
  const chats = synced && chatOn && (
    <Place
      icon={<MessagesSquare size={16} />}
      name="Chats"
      active={chatsOpen}
      onClick={() => (chatsOpen ? closeAskChat() : browseChats())}
      title="Every chat with your AI – about all your notes, a folder or a note"
    >
      <UnreadChats />
    </Place>
  )
  const workspacePlace = synced && wsOn && <WorkspacePlace />
  // At most MAX_PLACES buttons: the extras get the room the others leave (a feature that's off, no server), and
  // what doesn't fit goes under More. A new place goes in `extras` (those to
  // keep in sight the longest first) and, for when it fits, in `mainPlaces`.
  const extras = [calendar, flashcards, books, marks, library].filter((x) => x !== false)
  const others = [allNotes, tasks, chats, workspacePlace, jobs].filter(Boolean).length
  const fits = others + extras.length <= MAX_PLACES ? extras.length : Math.max(0, MAX_PLACES - 1 - others)
  const inMore = extras.slice(fits)
  const extra = (x: ExtraPlace | false) => x && !inMore.includes(x) && <ExtraButton place={x} />
  const mainPlaces = (
    <>
      {allNotes}
      {extra(calendar)}
      {tasks}
      {extra(flashcards)}
      {chats}
      {workspacePlace}
      {jobs}
      {extra(books)}
      {extra(marks)}
      {extra(library)}
      {inMore.length > 0 && <MorePlaces places={inMore} />}
    </>
  )

  return (
    <aside className={`sidebar${overlay ? ' overlay' : ''}`}>
      {look && <LookDialog target={look} onClose={() => setLook(null)} />}
      <header className="sidebar-head">
        <h1 className="app-name">
          <Wordmark />
        </h1>
        <SyncBadge />
        <button className="icon" onClick={() => onSettings()} aria-label="Settings">
          <SettingsIcon size={18} />
        </button>
        {onClose && (
          <button className="icon" onClick={onClose} aria-label="Hide folders" title="Hide folders">
            <PanelLeftClose size={18} />
          </button>
        )}
      </header>
      <div className="search-wrap">
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault()
            // put the keyboard away to see the results
            searchBox.current?.blur()
          }}
        >
          <Search size={16} />
          <textarea
            ref={searchBox}
            rows={1}
            enterKeyHint="search"
            placeholder={scopeLabel}
            aria-label={scopeLabel}
            value={search}
            autoCapitalize="off"
            onChange={(e) => onSearch(e.target.value.replace(/\n/g, ' '))}
            onFocus={() => setSearchFocus(true)}
            onBlur={() => setSearchFocus(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') (onSearch(''), searchBox.current?.blur())
              // Return searches (puts the keyboard away) instead of adding a line
              if (e.key === 'Enter') (e.preventDefault(), searchBox.current?.blur())
            }}
          />
          {search ? (
            <button type="button" className="search-commands" onClick={() => (onSearch(''), searchBox.current?.focus())} aria-label="Clear search" title="Clear search">
              <X size={15} />
            </button>
          ) : (
            onCommands && (
              <button type="button" className="search-commands" onClick={onCommands} aria-label="Commands" title="Commands and quick jump (⌘K)">
                <CommandIcon size={15} />
              </button>
            )
          )}
        </form>
        {search && (
          <button className="text search-cancel" onClick={() => (onSearch(''), searchBox.current?.blur())}>
            Cancel
          </button>
        )}
      </div>
      {!search.trim() && scope.length > 0 && (
        <div className="search-chips search-scope" onPointerDown={(e) => e.preventDefault()}>
          <span className="muted">Searching in</span>
          {scope.map((id) => (
            <span key={id} className="search-chip">
              <Folder size={12} /> {scopeName(id)}
              <button aria-label={`Stop searching only in ${scopeName(id)}`} onClick={() => toggleSearchFolder(id)}>
                <X size={12} />
              </button>
            </span>
          ))}
          <button className="text" onClick={() => setSearchFolders([])}>
            Everywhere
          </button>
        </div>
      )}
      {!search.trim() && searchFocus && (
        <SearchSuggestions
          onOpenNote={(id) => onOpenResult(id, '')}
          onPick={(q, folders) => {
            if (folders) setSearchFolders(folders)
            onSearch(q)
          }}
        />
      )}
      {search.trim() ? (
        <div className="folders sidebar-results">
          <ErrorBoundary inline resetKey={search}>
            <SearchResults query={search} activeNoteId={activeNoteId} onOpen={onOpenResult} />
          </ErrorBoundary>
        </div>
      ) : (
        <SideNav phone={phone} places={mainPlaces} listRef={folderList}>
        {pinnedNotes.length > 0 && (
          <>
            <SectionToggle label="Pinned" count={pinnedNotes.length} folded={isFolded(saved, PINNED_KEY)} onToggle={() => toggle(PINNED_KEY)} />
            {!isFolded(saved, PINNED_KEY) && pinnedNotes.map((n) => (
              <div
                key={n.id}
                {...row('note')}
                aria-current={n.id === activeNoteId || undefined}
                className={`folder-row special pinned-note${n.id === activeNoteId ? ' active' : ''}`}
                onClick={() => onOpenResult(n.id, '')}
                title={n.title || 'Untitled'}
              >
                <Pin size={15} /> <span className="folder-name">{n.title || 'Untitled'}</span>
              </div>
            ))}
          </>
        )}
        {smart.length > 0 && (
          <>
            <SectionToggle label="Smart folders" count={smart.length} folded={isFolded(saved, SMART_KEY)} onToggle={() => toggle(SMART_KEY)} />
            {!isFolded(saved, SMART_KEY) && smart.map((s) => (
              <div
                key={s.id}
                {...row()}
                className="folder-row special"
                onClick={() => {
                  setSearchFolders(s.folders)
                  onSearch(s.query)
                }}
                title={`Search: ${s.query}`}
              >
                <SearchCheck size={16} /> <span className="folder-name">{s.query}</span>
              </div>
            ))}
          </>
        )}
        <div className="section-label">
          Folders
          <div className="menu-anchor">
            <button className="icon" onClick={(e) => openMenu('root', e.currentTarget)} aria-label="Folder sort">
              <MoreHorizontal size={14} />
            </button>
            {menuFor === 'root' && (
              <Popover anchorRef={menuAnchor} align="right" onClose={() => setMenuFor(null)}>
                <div className="menu-label">Sort folders by</div>
                <SortChoices
                  sort={ws.rootSort}
                  reverse={ws.rootSortReverse}
                  onChange={(m, reverse) => workspaceDoc.transact(() => (getSettings(workspaceDoc).set('rootSort', m), getSettings(workspaceDoc).set('rootSortReverse', reverse)))}
                />
              </Popover>
            )}
          </div>
          <button className="icon" onClick={() => newFolder(null)} aria-label="New folder" title="New folder">
            <FolderPlus size={16} />
          </button>
        </div>
        {unfiled}
        <ul
          className="tree"
          role={tree.length ? 'tree' : undefined}
          aria-label="Folders"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            // dropped on empty space: move folder to the top level
            const p = getDrag(e)
            if (p?.kind === 'folder' && e.target === e.currentTarget) moveFolderTo(p.id, null)
          }}
        >
          {renderNodes(tree, 0)}
        </ul>
        {!tree.length && ws.loaded && <p className="empty-hint">No folders yet. Create one with the + button.</p>}
        {tags.length > 0 && (
          <>
            {/* folds away (remembered); open, the most-used few – the rest a tap away */}
            <SectionToggle label="Tags" count={tags.length} folded={tagsFolded} onToggle={() => toggle(TAGS_KEY)} />
            {!tagsFolded && (
              <ul className="tag-list" role="group" aria-label="Tags">
                {shownTags.map(([tag, count]) => (
                  <li
                    key={tag}
                    {...row()}
                    aria-current={(view.kind === 'tag' && view.tag === tag) || undefined}
                    className={`folder-row tag-row${view.kind === 'tag' && view.tag === tag ? ' active' : ''}`}
                    onClick={() => onView({ kind: 'tag', tag })}
                  >
                    <Hash size={15} /> <span className="folder-name">{tag}</span>
                    <span className="count">{count}</span>
                  </li>
                ))}
                {tags.length > TOP_TAGS && (
                  <li {...row()} className="folder-row tag-more" onClick={() => setAllTags(!allTags)}>
                    <span className="folder-name">{allTags ? 'Show fewer' : `Show all ${tags.length} tags`}</span>
                  </li>
                )}
              </ul>
            )}
          </>
        )}
        {templateCount > 0 && (
          <div {...row()} aria-current={view.kind === 'templates' || undefined} className={`folder-row special${view.kind === 'templates' ? ' active' : ''}`} onClick={() => onView({ kind: 'templates' })}>
            <LayoutTemplate size={16} /> <span className="folder-name">Templates</span>
            <span className="count">{templateCount}</span>
          </div>
        )}
        {/* once something is in it (or you're looking at it) */}
        {(ws.archivedNotes.length > 0 || ws.archivedFolderIds.size > 0 || inArchive) && (
          <div
            {...row()}
            aria-current={inArchive || undefined}
            className={`folder-row special${inArchive ? ' active' : ''}`}
            onClick={() => onView({ kind: 'archive' })}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const p = getDrag(e)
              if (p?.kind === 'folder') archiveFolder(p.id)
              else if (p?.kind === 'note') archiveNotes(p.ids ?? [p.id])
            }}
            title="Notes and folders you keep out of the way"
          >
            <Archive size={16} /> <span className="folder-name">Archive</span>
            <span className="count">{ws.archivedNotes.length || ''}</span>
          </div>
        )}
        <div
          {...row()} aria-current={view.kind === 'trash' || undefined} className={`folder-row special${view.kind === 'trash' ? ' active' : ''}`}
          onClick={() => onView({ kind: 'trash' })}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            const p = getDrag(e)
            if (p?.kind === 'folder') trashFolderUndoable(p.id)
            else if (p?.kind === 'note') trashNotes(p.ids ?? [p.id])
          }}
        >
          <Trash2 size={16} /> <span className="folder-name">Recently Deleted</span>
          <span className="count">{trashCount || ''}</span>
        </div>
        </SideNav>
      )}
      <Suspense fallback={null}>
        {sharing && <ShareWithDialog item={{ kind: 'folder', id: sharing }} name={ws.folders.find((x) => x.id === sharing)?.name ?? 'Folder'} onClose={() => setSharing(null)} />}
      </Suspense>
      {pw && (
        <PasswordDialog
          folderId={pw.folderId}
          folderName={ws.folders.find((x) => x.id === pw.folderId)?.name ?? 'Folder'}
          mode={pw.mode}
          onClose={() => setPw(null)}
          onDone={pw.then}
        />
      )}
    </aside>
  )
}

/** One of the main places (All Notes, Tasks…): a button in the block at the top. */
function Place({
  ref,
  icon,
  name,
  active = false,
  expanded,
  onClick,
  title,
  children,
}: {
  ref?: React.Ref<HTMLButtonElement>
  icon: ReactNode
  name: ReactNode
  active?: boolean
  /** it opens a menu: is that open? */
  expanded?: boolean
  onClick: () => void
  title?: string
  /** its count */
  children?: ReactNode
}) {
  return (
    <button
      ref={ref}
      type="button"
      data-row="item"
      className={`side-place${active ? ' active' : ''}`}
      aria-current={active || undefined}
      aria-haspopup={expanded === undefined ? undefined : 'menu'}
      aria-expanded={expanded}
      onClick={onClick}
      title={title}
    >
      {icon} <span className="folder-name">{name}</span>
      {children}
    </button>
  )
}

/** The arrow keys among the buttons, line by line; down from the last line goes on to the list. */
function placeKeys(e: React.KeyboardEvent<HTMLElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.side-place')]
  // two to a line, or one in a slim panel
  const line = all.filter((b) => b.offsetTop === all[0].offsetTop).length
  const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: line, ArrowUp: -line }[e.key]
  if (!by || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
  const at = all.indexOf(e.target as HTMLElement)
  if (at < 0) return
  e.preventDefault()
  const to = all[at + by] ?? (e.key === 'ArrowDown' ? e.currentTarget.parentElement?.querySelector<HTMLElement>('[data-row]:not(.side-place)') : null)
  to?.focus()
}

/** The folders and what's with them, under the main places: these stay put on wider screens, and scroll along on a phone. */
function SideNav({ phone, places, listRef, children }: { phone: boolean; places: ReactNode; listRef: React.RefObject<HTMLElement | null>; children: ReactNode }) {
  const block = (
    <div className="side-places" onKeyDown={placeKeys}>
      {places}
    </div>
  )
  if (phone)
    return (
      <nav className="folders" ref={listRef}>
        {block}
        {children}
      </nav>
    )
  return (
    <nav className="side-nav">
      <div className="side-nav-in">
        {block}
        <div className="folders" ref={listRef as React.RefObject<HTMLDivElement | null>}>
          {children}
        </div>
      </div>
    </nav>
  )
}

/** A section's heading that folds it away (remembered, lib/folderFold), with how many it holds. */
function SectionToggle({ label, count, folded, onToggle }: { label: string; count: number; folded: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="section-label section-toggle" onClick={onToggle} aria-expanded={!folded}>
      <ChevronRight size={14} className={`section-chevron${folded ? '' : ' open'}`} /> {label}
      <span className="section-count">{count}</span>
    </button>
  )
}

/** The most buttons in the block at the top, More among them. */
const MAX_PLACES = 6

/** A place that goes under More when there's no room for its own button. */
interface ExtraPlace {
  id: string
  icon: LucideIcon
  name: string
  active?: boolean
  onClick: () => void
  title: string
  count: number
  /** what the count says needs you now, in words: counted on More too */
  waiting?: string
  urgent?: boolean
}

function ExtraButton({ place: p }: { place: ExtraPlace }) {
  return (
    <Place icon={<p.icon size={16} />} name={p.name} active={p.active} onClick={p.onClick} title={p.title}>
      {p.count > 0 && (
        <span className={`count${p.urgent ? ' due-now' : ''}`} title={p.waiting}>
          {p.count}
        </span>
      )}
    </Place>
  )
}

/** "More": a menu with the places there's no room for, and how much in them needs you. */
function MorePlaces({ places }: { places: ExtraPlace[] }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  const waiting = places.filter((p) => p.waiting)
  return (
    <>
      <Place
        ref={button}
        icon={<MoreHorizontal size={16} />}
        name="More"
        active={places.some((p) => p.active)}
        expanded={open}
        onClick={() => setOpen(!open)}
        title={places.map((p) => p.name).join(', ')}
      >
        {waiting.length > 0 && (
          <span className={`count${waiting.some((p) => p.urgent) ? ' due-now' : ''}`} title={waiting.map((p) => p.waiting).join(', ')}>
            {waiting.reduce((n, p) => n + p.count, 0)}
          </span>
        )}
      </Place>
      {open && (
        <Popover anchorRef={button} align="right" onClose={close}>
          {places.map((p) => (
            <button key={p.id} className={p.active ? 'sort-on' : undefined} aria-current={p.active || undefined} onClick={p.onClick} title={p.title}>
              <p.icon size={14} /> {p.name}
              {p.count > 0 && <span className="menu-hint">{p.waiting ?? p.count}</span>}
            </button>
          ))}
        </Popover>
      )}
    </>
  )
}

/** "Jobs" in the sidebar: how many are running or waiting, or that one failed since you last looked. */
function JobsPlace({ active, onClick }: { active: boolean; onClick: () => void }) {
  const counts = useJobs((s) => s.counts)
  const lastFailed = useJobs((s) => Math.max(0, ...s.jobs.filter((j) => j.status === 'failed' && j.origin !== 'auto').map((j) => j.finishedAt ?? 0)))
  const [seen, setSeen] = useState(() => safeLocalGet<number>('nodaro.jobsSeen', 0))
  if (active && lastFailed > seen) {
    setSeen(lastFailed)
    safeLocalSet('nodaro.jobsSeen', lastFailed)
  }
  const waiting = counts.queued + counts.paused + counts.running
  return (
    <Place icon={counts.running ? <Loader2 size={16} className="spin" /> : <Activity size={16} />} name="Jobs" active={active} onClick={onClick}>
      {waiting > 0 ? (
        <span className="count" title={`${counts.running} running, ${counts.queued} waiting${counts.paused ? `, ${counts.paused} paused` : ''}`}>
          {waiting}
        </span>
      ) : (
        lastFailed > seen && (
          <span className="count due-now" title="A job failed">
            !
          </span>
        )
      )}
    </Place>
  )
}

/**
 * On a workspace project's notes folder: a spinner while an AI works for it (an automation, or a Claude session on a
 * to-do), and how many to-dos wait for AI. Tapped while one runs: its terminal in the Workspace.
 */
function ProjectWorkBadge({ w }: { w: ProjectWork }) {
  const running = useRunningAutomations()
  const busy = w.running > 0 || w.working > 0
  const where = busyNotes(w, running)
  const waitingIn = (w.notes ?? []).filter((n) => n.ready > 0).map((n) => n.title)
  const title = `${w.name}: ${[
    w.running > 0 && `${w.running} automation${w.running === 1 ? '' : 's'} running`,
    w.working > 0 && `AI working on ${w.working} to-do${w.working === 1 ? '' : 's'}`,
    where.length > 0 && `in ${where.map((t) => `“${t}”`).join(', ')}`,
    w.ready > 0 && `${w.ready} to-do${w.ready === 1 ? '' : 's'} waiting for AI${waitingIn.length ? ` (in ${waitingIn.map((t) => `“${t}”`).join(', ')})` : ''}`,
  ]
    .filter(Boolean)
    .join(' · ')}`
  return (
    <span
      role="img"
      className={`project-work${busy ? ' busy' : ''}${w.running > 0 ? ' watch' : ''}`}
      title={busy ? `${title}. Tap to watch it.` : title}
      aria-label={`${w.name}: ${workLabel(w, running)}`}
      onClick={
        w.running > 0
          ? (e) => {
              e.stopPropagation()
              watchAutomation({ name: w.name, projectId: w.projectId })
            }
          : undefined
      }
    >
      {busy && <Loader2 size={12} className="spin" />}
      {w.ready > 0 && (
        <>
          <ListTodo size={12} />
          {w.ready}
        </>
      )}
    </span>
  )
}

/** "Workspace" in the sidebar: a spinner and how many while automations are running, as Jobs does. */
function WorkspacePlace() {
  const running = useRunningAutomations()
  const busy = running.length > 0
  const title = busy
    ? `Running now: ${running.map((a) => `${a.name}${a.projectName ? ` (${a.projectName})` : ''}`).join(', ')}. Open to watch it.`
    : 'Your projects: code, terminals that keep running, git and notes – with your AI connected to your notes'
  return (
    <Place
      icon={busy ? <Loader2 size={16} className="spin" /> : <TintIcon icon={FolderCode} color={WORKSPACE_COLOR} size={16} />}
      name={<TintText color={WORKSPACE_COLOR}>Workspace</TintText>}
      onClick={() => (running.length === 1 ? watchAutomation(running[0]) : openWorkspace())}
      title={title}
    >
      {busy && (
        <span className="count" aria-label={`${running.length} automation${running.length === 1 ? '' : 's'} running`}>
          {running.length}
        </span>
      )}
    </Place>
  )
}

/** Beside Tasks: how many AI to-dos wait on you (an AI asked, or finished and left you something to do). Opens Tasks › AI. */
function WaitingOnYou() {
  const n = useWaitingOnYou()
  return n ? (
    <span
      className="count you"
      title={`${n} thing${n === 1 ? '' : 's'} waiting on you – open them in Tasks › AI`}
      onClick={() => (safeLocalSet('nodaro.tasksState', 'ai'), setTimeout(() => window.dispatchEvent(new Event(SHOW_AI_QUEUE))))}
    >
      {n}
    </span>
  ) : null
}

/** Beside Chats: how many chats have an answer not read yet. */
function UnreadChats() {
  const n = useUnreadChats()
  return n ? (
    <span className="ask-unread" aria-label={`${n} chat${n === 1 ? '' : 's'} with new answers`} title={`${n} chat${n === 1 ? '' : 's'} with new answers`}>
      {n}
    </span>
  ) : null
}
