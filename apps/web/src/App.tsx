import { Capacitor } from '@capacitor/core'
import { Fragment, Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { ArrowLeft, FolderCode, PanelLeft, X } from 'lucide-react'
import { getNotes, hasTimeline, isoDate, readNote, videoOf } from '@nodaro/core'
import { Sidebar, type View } from './components/Sidebar'
import { NoteList } from './components/NoteList'
import { setJobNavigator, useRunningAutomations } from './lib/jobs'
import { PhoneNav } from './components/PhoneNav'
import { placeFolder, placeSearch, usePhonePlaces, type PlaceId } from './lib/phonePlaces'
import { setSearchFolders, useSearchScope } from './lib/searchScope'
import { PhoneSearch, type PhoneSearchHandle } from './components/PhoneSearch'
import { watchAutomation } from './lib/terminal'
import { isFeatureOn, setFeature, useFeature } from './lib/features'
import { showActionToast, showToast } from './lib/toast'
import { SHOW_SAVED, aiQueueStore, showSavedForLater } from './lib/aiQueue'
import { calibreOn } from './lib/calibre'
import { SETTINGS_ENTRIES, SETTINGS_TABS, type SettingsTab } from './components/settingsTabs'
import type { MoveTarget } from './components/MoveDialog'
import { TintIcon, WORKSPACE_COLOR } from './lib/folderLook'
import { getWorkspace, useNoteDoc, useWorkspace, workspaceDoc } from './lib/workspace'
import { isSyncConfigured, settings } from './lib/settings'
import { usePencilInteractions } from './drawing/pencilInteractions'
import { safeLocalGet, safeLocalSet, useStore } from './lib/store'
import { ALL_NOTES, DOCK_MEDIA, askChat, browseChats, closeAskChat, hideAskChat, lastChatTarget, openAskChat, openChatRef, stopBrowsing, toggleAskChat } from './lib/askChat'
import { startReminders } from './lib/reminders'
import { startPush } from './lib/push'
import { resumeRecording } from './lib/recorder'
import { RecordingPill } from './components/RecordingPill'
import { LockedScreen } from './components/LockedScreen'
import { NoteOpening } from './components/NoteOpening'
import type { ImportTab, PhotoKind } from './components/WebImportDialog'
import { AskChatHost } from './components/AskChatHost'
import { useAskLeft } from './components/AskChatDock'
import { refsStore } from './lib/refs'
import { useFolderAccess } from './lib/folderLock'
import { Toaster } from './components/Toaster'
import { DemoBanner } from './components/DemoBanner'
import { checkDemo } from './lib/demo'
import { HideKeyboardButton } from './components/HideKeyboardButton'
import { Panel } from './components/Panel'
import { refreshAiApps } from './lib/aiApps'
import { ColumnResizer, savedColumnWidths } from './components/ColumnResizer'
import { StackColumn } from './components/StackColumn'
import { ColumnDrag } from './components/ColumnDrag'
import { useWsLayout, wsLayout, wasWorkspaceShown, rememberWorkspaceShown, setWsLayout, moveWorkspace, PLACE_TEXT, SIDE_TEXT, type WsPlace, type WsSide } from './lib/workspaceLayout'
import { DEFAULT_LAYOUT, columnLayout, columnOf, hasStacks, isStacked, moveColumns, stackPanel, useColumnLayout, type PanelId } from './lib/columns'
import { shouldShowTour } from './lib/tourSeen'
import { noteOpened } from './lib/recentNotes'
import { addTab, besideTab, closeTab, nextTab, noteShown as tabShows, pruneTabs, setSide, setSplit, setTabOpener, tabs as tabsStore, useSplit, useTabs, type SplitPlace } from './lib/noteTabs'
import { moveTabBy, NoteTabs } from './components/NoteTabs'
import { SplitResizer } from './components/SplitResizer'
import { PaneDropLayer } from './components/PaneDrag'
import { registerCommands, type Command } from './lib/commands'
import { createFolder, createNote } from '@nodaro/core'
import { archiveNotes, pinNotes, trashNotes } from './lib/noteActions'
import { newNoteFromTemplate } from './lib/templates'
import { fillIfLeftEmpty, showToday } from './lib/daily'
import { isKeptOffline, setKeepOffline } from './lib/offline'
import { openItem } from './lib/itemJump'
import { board, closeBoard, openBoard } from './lib/board'
import { closeReading, openReading, reading } from './lib/readOrder'
import { presenting } from './lib/present'
import { packageAsk } from './lib/packageAsk'
import { reviewing } from './lib/review'
import { filming, openVideo } from './lib/videos'
import { countSettings } from './lib/wordCount'
import { fieldsUi, openTable } from './lib/fields'
import { booksPage, closeBooks, showBooks } from './lib/booksPage'
import { closeMarks, marksPage, showMarks } from './lib/marksPage'
import { checkLibrary, closeLibrary, libraryPage, showLibrary, useHasLibrary } from './lib/libraryPage'
import { closeStudy, openStudy, startDeckCounts, studying } from './lib/studyCount'
import { closeImageViewer, imageViewer } from './lib/imageViewer'
import { closeFileViewer, fileViewer } from './lib/fileViewer'
import { quickAction, startAppLinks, type LinkAction } from './lib/appLinks'
import * as Y from 'yjs'
import { getContent, noteDocName } from '@nodaro/core'
import { sync, syncStatus } from './lib/sync'
import { hideKeyboardIfTyping, holdCaretScroll } from './lib/keyboard'
import { placeWithoutRoom } from './lib/noteRoom'
import { rememberScroll, scrollPlace, type Place } from './lib/scrollMemory'
import { useMedia } from './lib/media'
import { topLayer } from './lib/layers'
import { lastPlace, placeTurn, rememberPlace, tabTurn, useEdgeTurns } from './placeSwipe'
import { type Column, useSideSwipe, type Pane, usePaneSwipe } from './appSwipe'
import { useTheme } from './useTheme'
import { startAnnouncer } from './lib/announce'
import { controlsHelp, startKeyboardNav } from './lib/keyboardNav'
import { ringIn, setPadApp, startController, toList } from './lib/controller'
import { noteBesideInList } from './lib/stepNote'
import { stepTextSize } from './lib/textSize'
import { startMeeting } from './lib/meeting'
import { later, loadLater } from './lib/later'

// opened now and then: loaded the first time they are (a smaller app to start)
/**
 * The note editor (tiptap and ProseMirror, the app's biggest part) isn't needed to show the folders
 * and the note list, so it loads beside them: at once when a note is open at start, otherwise as
 * soon as the app is idle, so opening a note doesn't wait for it.
 *
 * Not React.lazy: a render that resumes after a lazy component loads is time-sliced, and tiptap's
 * useEditor destroys its editor if the render isn't committed within 1 ms ("The editor view is not
 * available"). Rendered from state once the module is here, the editor mounts in one go as before.
 */
// (the second note beside the open one comes with it: it only shows once there's an editor)
type EditorModule = Pick<typeof import('./editor/Editor') & typeof import('./components/SideNote'), 'NoteEditor' | 'SideNote'>
let editorModule: EditorModule | null = null
let editorLoading: Promise<EditorModule> | null = null
const loadEditor = () =>
  (editorLoading ??= Promise.all([import('./editor/Editor'), import('./components/SideNote')]).then(([{ NoteEditor }, { SideNote }]) => (editorModule = { NoteEditor, SideNote })).catch((err) => {
    editorLoading = null
    throw err
  }))
function useEditorModule(wanted: boolean): EditorModule | null {
  const [mod, setMod] = useState(editorModule)
  useEffect(() => {
    if (mod || !wanted) return
    let live = true
    loadEditor().then((m) => live && setMod(() => m), (err) => console.error('Nodaro: could not load the editor', err))
    return () => {
      live = false
    }
  }, [mod, wanted])
  return mod
}
const CommandPalette = later(() => import('./components/CommandPalette').then((m) => m.CommandPalette))
const SettingsDialog = lazy(() => import('./components/SettingsDialog').then((m) => ({ default: m.SettingsDialog })))
const Workspace = lazy(() => import('./components/workspace/Workspace').then((m) => ({ default: m.Workspace })))
const TerminalView = lazy(() => import('./components/TerminalView').then((m) => ({ default: m.TerminalView })))
const MoveDialog = lazy(() => import('./components/MoveDialog').then((m) => ({ default: m.MoveDialog })))
const VideoScenes = lazy(() => import('./components/VideoScenes').then((m) => ({ default: m.VideoScenes })))
const ReadThrough = lazy(() => import('./components/ReadThrough').then((m) => ({ default: m.ReadThrough })))
const Present = lazy(() => import('./components/Present').then((m) => ({ default: m.Present })))
const ReviewChanges = lazy(() => import('./components/ReviewChanges').then((m) => ({ default: m.ReviewChanges })))
const PackageDialog = lazy(() => import('./components/PackageDialog').then((m) => ({ default: m.PackageDialog })))
const WordGoal = lazy(() => import('./components/WordGoal').then((m) => ({ default: m.WordGoal })))
const BooksPage = lazy(() => import('./components/BooksPage').then((m) => ({ default: m.BooksPage })))
const ReferencesDialog = lazy(() => import('./components/References').then((m) => ({ default: m.ReferencesDialog })))
const LibraryPage = lazy(() => import('./components/LibraryPage').then((m) => ({ default: m.LibraryPage })))
const MarksPage = lazy(() => import('./components/MarksPage').then((m) => ({ default: m.MarksPage })))
const StudyAll = lazy(() => import('./components/StudyAll').then((m) => ({ default: m.StudyAll })))
const ImageViewer = lazy(() => import('./components/ImageViewer').then((m) => ({ default: m.ImageViewer })))
const FileViewer = lazy(() => import('./components/FileViewer').then((m) => ({ default: m.FileViewer })))
const UpdateBanner = lazy(() => import('./components/UpdateBanner').then((m) => ({ default: m.UpdateBanner })))
const FieldsTable = lazy(() => import('./components/FieldsTable').then((m) => ({ default: m.FieldsTable })))
const FieldsEditor = lazy(() => import('./components/FieldsEditor').then((m) => ({ default: m.FieldsEditor })))
const ProjectView = lazy(() => import('./components/ProjectView').then((m) => ({ default: m.ProjectView })))
const WebImportDialog = lazy(() => import('./components/WebImportDialog').then((m) => ({ default: m.WebImportDialog })))
const JobsPanel = lazy(() => import('./components/JobsPanel').then((m) => ({ default: m.JobsPanel })))
const Tour = lazy(() => import('./components/Tour').then((m) => ({ default: m.Tour })))
const ControlsHelp = lazy(() => import('./components/ControlsHelp').then((m) => ({ default: m.ControlsHelp })))
const ServerGuideDialog = lazy(() => import('./components/ServerGuide').then((m) => ({ default: m.ServerGuideDialog })))

interface Nav {
  view: View
  noteId: string | null
}

export function App() {
  useTheme()
  usePencilInteractions()
  useEffect(() => {
    // the editor, ready before the first note is opened (see loadEditor)
    const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 200))
    idle(() => {
      void loadEditor()
      loadLater()
    })
    // the public demo: notes stay in this browser, with sample notes (lib/demo.ts)
    void checkDemo()
  }, [])
  const ws = useWorkspace()
  useEffect(() => startDeckCounts(), [])
  // whether the server has an AI of its own ("Give it to your AI"): asked here, not only by the
  // folder list – on a phone that opens straight into a note, the folder list isn't there
  useEffect(() => void refreshAiApps(), [])
  const narrow = useMedia('(max-width: 699px)')
  // the folders and notes columns as wide as they were dragged to (see ColumnResizer)
  const [columnWidths] = useState(savedColumnWidths)
  // tablets and computers: folders, notes and the note side by side (the
  // columns get narrower on smaller screens); phones show one at a time
  const wide = !narrow
  const [nav, setNavState] = useState<Nav>(() => safeLocalGet<Nav>('nodaro.nav', { view: { kind: 'all' }, noteId: null }))
  const [pane, setPane] = useState<'folders' | 'list' | 'note'>(nav.noteId ? 'note' : 'folders')
  /** iPad/desktop: 3 = folders + notes + note, 2 = notes + note, 1 = note only (full screen) */
  const [layout, setLayoutState] = useState<1 | 2 | 3>(() => safeLocalGet<{ v: 1 | 2 | 3 }>('nodaro.layout', { v: 3 }).v)
  const setLayout = (v: 1 | 2 | 3) => {
    setLayoutState(v)
    safeLocalSet('nodaro.layout', { v })
  }
  /** medium screens: the folder list slides over the notes */
  const [overlay, setOverlay] = useState(false)
  // open: on the category you were last in (true), or a given one
  const [settingsOpen, setSettingsOpen] = useState<boolean | SettingsTab>(false)
  /** …and at one of its sections */
  const [settingsAt, setSettingsAt] = useState<string>()
  useEffect(() => {
    if (!settingsOpen) setSettingsAt(undefined)
  }, [settingsOpen])
  const customizeBar = () => (setSettingsAt('Bottom bar'), setSettingsOpen('general'))
  // the terminal on the server (Settings › Advanced › Workspace, or the command list)
  const [terminalOpen, setTerminalOpen] = useState(false)
  useEffect(() => {
    const open = () => (setSettingsOpen(false), setTerminalOpen(true))
    window.addEventListener('nodaro:terminal', open)
    // a page of Settings asked for from elsewhere (the sync badge's "Set up a server…")
    const settingsTab = (e: Event) => setSettingsOpen(((e as CustomEvent<SettingsTab | undefined>).detail as SettingsTab) ?? true)
    window.addEventListener('nodaro:settings', settingsTab)
    return () => {
      window.removeEventListener('nodaro:terminal', open)
      window.removeEventListener('nodaro:settings', settingsTab)
    }
  }, [])
  // the workspace (projects: code, terminals and notes): open; hidden behind a note opened from it; or closed – still
  // there, so its terminal tabs stay connected and open again as they were
  // big screens open it docked (along the bottom, unless moved) as it was left – shown the first time
  const [workspace, setWorkspaceState] = useState<'never' | 'open' | 'hidden' | 'closed'>(() =>
    window.matchMedia?.('(min-width: 1100px)').matches && isSyncConfigured() && wsLayout.get().docked && wasWorkspaceShown() ? 'open' : 'never',
  )
  // once opened, a "Workspace" pill stays at the bottom so it's one tap away (until dismissed with its ×)
  const [wsPillOff, setWsPillOff] = useState(false)
  const setWorkspace = (w: 'open' | 'hidden' | 'closed') => {
    setWorkspaceState(w)
    if (w === 'open') setWsPillOff(false)
    if (w !== 'hidden') rememberWorkspaceShown(w === 'open')
  }
  // big screens: the workspace can sit beside the notes instead of over them
  const canDock = useMedia('(min-width: 1100px)')
  // …at the right, the left or along the bottom (lib/workspaceLayout; drag its top bar to move it)
  const wsLay = useWsLayout()
  const setDocked = (v: boolean) => setWsLayout({ docked: v })
  // Settings › General › Features: the workspace turned off – it isn't loaded or shown, and nothing opens it
  const wsOn = useFeature('workspace')
  const wsDocked = wsOn && canDock && wsLay.docked && workspace === 'open'
  const wsPlace = wsDocked ? wsLay.place : null
  // Ctrl+` (like an editor's terminal): the workspace and back (caught first, so a terminal in it doesn't take it)
  const workspaceRef = useRef(workspace)
  workspaceRef.current = workspace
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.code !== 'Backquote' || !isSyncConfigured() || !isFeatureOn('workspace')) return
      e.preventDefault()
      e.stopPropagation()
      setSettingsOpen(false)
      setWorkspace(workspaceRef.current === 'open' ? 'closed' : 'open')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    const open = () => {
      if (!isFeatureOn('workspace')) return showActionToast('The workspace is turned off', 'Turn it on', () => (setFeature('workspace', true), setSettingsOpen(false), setWorkspace('open')))
      setSettingsOpen(false)
      setWorkspace('open')
    }
    window.addEventListener('nodaro:workspace', open)
    return () => window.removeEventListener('nodaro:workspace', open)
  }, [])
  const [paletteOpen, setPaletteOpen] = useState(false)
  /** Import a web page (from ⌘K): the folder it goes in */
  const [webImport, setWebImport] = useState<{ folderId: string | null; startOn?: { tab: ImportTab; kind?: PhotoKind }; url?: string } | null>(null)
  const [tourOpen, setTourOpen] = useState(shouldShowTour)
  // "Here's what your server can do" as a window (lib/guide: ⌘K, the tips, Settings › General › Help)
  const [guideOpen, setGuideOpen] = useState(false)
  useEffect(() => {
    const guide = () => (setSettingsOpen(false), setTourOpen(false), setGuideOpen(true))
    const tips = () => (setSettingsOpen(false), setGuideOpen(false), setTourOpen(true))
    window.addEventListener('nodaro:guide', guide)
    window.addEventListener('nodaro:tips', tips)
    return () => {
      window.removeEventListener('nodaro:guide', guide)
      window.removeEventListener('nodaro:tips', tips)
    }
  }, [])
  const [moving, setMoving] = useState<MoveTarget | null>(null)
  // (asked from a menu that isn't here: askWhereTo in lib/noteActions)
  useEffect(() => {
    const move = (e: Event) => setMoving((e as CustomEvent<MoveTarget>).detail)
    window.addEventListener('nodaro:move', move)
    return () => window.removeEventListener('nodaro:move', move)
  }, [])

  const setNav = (n: Nav) => {
    setNavState(n)
    safeLocalSet('nodaro.nav', n)
  }

  // If the open note was deleted (here or on another device), close it.
  const meta = nav.noteId ? getNotes(workspaceDoc).get(nav.noteId) : undefined
  const note = meta ? readNote(meta) : null
  useEffect(() => {
    if (!ws.loaded || !nav.noteId || (note && !note.trashedAt)) return
    // more notes open in tabs: the one beside it shows instead
    const other = closeTab(nav.noteId, nav.noteId)
    if (other && isOpenable(other)) return setNav({ ...nav, noteId: other })
    // back to the list of the folder it was in
    const folder = note?.folderId ? ws.folders.find((f) => f.id === note.folderId && !f.trashedAt) : undefined
    const view: View = !note ? nav.view : folder ? { kind: 'folder', folderId: folder.id } : nav.view.kind === 'folder' ? { kind: 'all' } : nav.view
    setNav({ ...nav, view, noteId: null })
    if (narrow && pane === 'note') setPane('list')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, nav.noteId])

  // iOS app: reminders for due items; tapping one opens its note
  const openFromReminder = useRef<(id: string, find?: string) => void>(() => undefined)
  openFromReminder.current = (id, find) => {
    closeBooks()
    closeMarks()
    closeLibrary()
    // (at the item it's about, when it says – a due item's text)
    const q = find?.trim()
    setFindOnOpen((f) => (q ? { noteId: id, query: q, n: (f?.n ?? 0) + 1 } : null))
    setNav({ ...nav, noteId: id })
    setPane('note')
  }
  // …at one to-do in it, when the notification is about one (wherever that is now)
  const openAt = useRef((id: string, item?: string) => (item ? void openItem(id, item, { open: (at) => openFromReminder.current(at) }) : openFromReminder.current(id)))
  useEffect(() => startReminders((id, find) => openFromReminder.current(id, find)), [])
  // iOS app: a recording still running (the page was reloaded) shows again
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => resumeRecording(nav.noteId), [])
  // the notes opened last (⌘K and search offer them)
  useEffect(() => noteOpened(nav.noteId), [nav.noteId])
  // tabs (lib/noteTabs): the note shows in the tab you're on; deleted notes leave theirs
  const openTabs = useTabs()
  const splitLayout = useSplit()
  // a note shown beside the open one counts as opened too, but the open one stays the latest
  // (opening the side note swaps the two)
  useEffect(() => {
    const main = nav.noteId
    if (narrow || !main || !openTabs.side || openTabs.side === main) return
    noteOpened(openTabs.side)
    noteOpened(main)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTabs.side, narrow])
  const shownBefore = useRef<string | null>(null)
  useEffect(() => {
    tabShows(shownBefore.current, nav.noteId)
    shownBefore.current = nav.noteId
  }, [nav.noteId])
  useEffect(() => {
    if (ws.loaded) pruneTabs(isOpenable)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws])
  // iOS app: tapping a notification from the server opens what it's about
  useEffect(() => startPush({ note: (id, item) => openAt.current(id, item), search: (q) => appRef.current.showSearch(q) }), [])
  // iOS app: things shared to Nodaro become notes
  useEffect(() => {
    // (only there, so it isn't loaded anywhere else)
    if (Capacitor.isNativePlatform()) void import('./lib/shareInbox').then((m) => m.startShareInbox((id) => openFromReminder.current(id)))
  }, [])
  // widget, Siri / Shortcuts and home-screen shortcuts: new note, record, scan…
  const onLink = useRef<(a: LinkAction) => void>(() => undefined)
  const [linkedFolder, setLinkedFolder] = useState<string | null>(null)
  onLink.current = (a) => {
    if (a.kind === 'folder') return setLinkedFolder(a.folderId)
    if (a.kind === 'open') (closeReading(), closeStudy(), closeBooks(), closeMarks(), closeLibrary()) // (a folder being read in order, or flash cards, lie over the note)
    if (a.kind === 'open') return a.item ? openAt.current(a.noteId, a.item) : openFromReminder.current(a.noteId, a.find)
    if (a.kind === 'search') return showSearch(a.query)
    if (a.kind === 'chat') return openChatRef(a)
    if (a.kind === 'clip') return setWebImport({ folderId: nav.view.kind === 'folder' ? nav.view.folderId : null, startOn: { tab: 'web' }, url: a.url })
    if (a.kind === 'today') return void showToday((id) => openFromReminder.current(id))
    const id = createNote(workspaceDoc, { folderId: nav.view.kind === 'folder' ? nav.view.folderId : null })
    if (a.text) {
      const { handle, close } = sync.open(noteDocName(id))
      void handle.loaded.then(() => {
        const p = new Y.XmlElement('paragraph')
        p.insert(0, [new Y.XmlText(a.text!)])
        getContent(handle.doc).insert(0, [p])
        close()
      })
    }
    if (a.then) quickAction.set({ noteId: id, action: a.then })
    openFromReminder.current(id)
  }
  useEffect(() => startAppLinks((a) => onLink.current(a)), [])

  // a note in a locked folder (opened from a link, a reminder…) asks for the password first
  const access = useFolderAccess()
  const noteLockedBy = note && access.noteHidden(note) ? access.lockOwner(note.folderId!) : null
  const noteDoc = useNoteDoc(note && !note.trashedAt && !noteLockedBy ? nav.noteId : null)
  const Editor = useEditorModule(Boolean(nav.noteId))
  // (a daily note an older version left empty, in an encrypted folder)
  const openDaily = noteDoc?.ready && note?.daily ? note.daily : null
  useEffect(() => {
    if (openDaily && nav.noteId) void fillIfLeftEmpty(nav.noteId, openDaily).catch(() => undefined)
  }, [openDaily, nav.noteId])

  /** a note opened from search results opens with the find bar on the search text */
  const [findOnOpen, setFindOnOpen] = useState<{ noteId: string; query: string; n: number } | null>(null)
  /**
   * Notes reached by following links, like a browser's history: swipe in from
   * the left edge to go back, from the right edge to go forward. Opening a note
   * any other way (the list, search, a new note) starts over.
   */
  const [trail, setTrail] = useState<{ back: string[]; forward: string[] }>({ back: [], forward: [] })
  /** the search text in the folders panel (its results show there) */
  const [search, setSearch] = useState('')
  /** the open note came from the search results: going back returns to them */
  const [fromSearch, setFromSearch] = useState(false)
  /** phones: the Search screen (PhoneSearch) while it's open, and where its Cancel goes back to */
  const [searching, setSearching] = useState<{ query: string; from: { pane: Pane; noteId: string | null } } | null>(null)
  const searchScreen = useRef<PhoneSearchHandle>(null)
  /** it's what's on screen (a note opened from it covers it; going back shows it again) */
  const searchShown = narrow && searching !== null && pane !== 'note'
  const openNote = (id: string, query?: string) => {
    closeBooks()
    closeMarks()
    closeLibrary() // (these pages lie over the note)
    const q = query?.trim()
    setFindOnOpen((f) => (q ? { noteId: id, query: q, n: (f?.n ?? 0) + 1 } : null))
    setFromSearch(Boolean(q))
    setListExpanded(false)
    setNav({ ...nav, noteId: id })
    setPane('note')
    setTrail({ back: [], forward: [] })
  }
  /** close a tab: the one beside it shows, when it was the open one */
  const closeNoteTab = (id: string) => {
    const open = closeTab(nav.noteId, id)
    if (open) openNote(open)
    else if (open === null) setNav({ ...nav, noteId: null })
  }
  /** a note in a tab of its own (the notes list's menu, ⌘-click on a link…) */
  const openInTab = (id: string) => {
    addTab(nav.noteId, id)
    openNote(id)
  }
  /** a note beside the open one (iPad / computer) */
  const openBesideNote = (id: string, place?: SplitPlace) => {
    if (narrow) return openInTab(id)
    if (place) setSplit({ place })
    if (!nav.noteId) return openNote(id)
    if (id === nav.noteId) return
    // (a tab of its own moves beside)
    closeTab(nav.noteId, id)
    setSide(id)
  }
  /** phones: the Search screen, over the folders or the list (from a note, back to the list under it) */
  const openSearch = (query?: string) => {
    setSearching((s) => ({ query: query ?? s?.query ?? '', from: s?.from ?? { pane, noteId: nav.noteId } }))
    if (pane === 'note') setPane('list')
  }
  // a phone turned on its side gets the wide layout: the search goes on in the folders panel's box
  useEffect(() => {
    if (narrow || !searching) return
    if (searching.query) setSearch(searching.query)
    setSearching(null)
  }, [narrow, searching])
  /** search from elsewhere (⌘K, a Shortcut): the Search screen on a phone, else the folders panel */
  const showSearch = (query: string) => {
    if (narrow) return openSearch(query)
    setSearch(query)
    if (wide) setLayout(3)
    else setOverlay(true)
  }
  /** follow a link in a note – to a place in the note it points to, when it says ("G206") */
  const followLink = (id: string, find?: string) => {
    const q = find?.trim()
    setFindOnOpen((f) => (q ? { noteId: id, query: q, n: (f?.n ?? 0) + 1 } : null))
    if (id === nav.noteId) return
    if (nav.noteId) setTrail({ back: [...trail.back, nav.noteId].slice(-100), forward: [] })
    setNav({ ...nav, noteId: id })
    setPane('note')
  }
  /** links followed from inside a note: the places to come back to (the note, and how far down it was) */
  const [backTo, setBackTo] = useState<{ noteId: string; scroll: number; place: Place | null }[]>([])
  const viaLink = useRef(false)
  // "Back to chat" is showing: the link's way back goes above it
  const chatAside = useStore(askChat, (s) => Boolean(s.target && s.hidden))
  const restoreScroll = useRef<number | null>(null)
  const followFromNote = (id: string, find?: string) => {
    if (nav.noteId) {
      const box = document.querySelector<HTMLElement>('.note-main .editor-scroll')
      const scroll = box ? placeWithoutRoom(box) : 0
      setBackTo((b) => [...b, { noteId: nav.noteId!, scroll, place: scrollPlace(nav.noteId!) }].slice(-30))
      // to another note: that change of note isn't one that forgets the way back
      viaLink.current = id !== nav.noteId
    }
    followLink(id, find)
  }
  const goBackTo = () => {
    const last = backTo.at(-1)
    if (!last) return
    setBackTo((b) => b.slice(0, -1))
    setFindOnOpen(null)
    if (last.noteId === nav.noteId) {
      restoreScroll.current = last.scroll
      return void scrollBack()
    }
    if (!isOpenable(last.noteId)) return
    // (the note goes back to its place by itself as it opens)
    rememberScroll(last.noteId, last.place)
    viaLink.current = true
    setNav({ ...nav, noteId: last.noteId })
    setPane('note')
  }
  /** back where it was: once the note has drawn (a long one takes a moment) */
  const scrollBack = () => {
    const to = restoreScroll.current
    if (to === null) return
    let tries = 0
    const go = () => {
      const el = document.querySelector('.note-main .editor-scroll')
      if (el && (el.scrollHeight - el.clientHeight >= to || tries > 40)) {
        el.scrollTop = to
        restoreScroll.current = null
      } else if (tries++ <= 40) requestAnimationFrame(go)
    }
    requestAnimationFrame(go)
  }
  // opened some other way (the list, search): the way back is forgotten
  useEffect(() => {
    if (viaLink.current) viaLink.current = false
    else setBackTo([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.noteId])
  const noteTitle = (id: string) => {
    const m = getNotes(workspaceDoc).get(id)
    return (m && readNote(m).title) || 'the note'
  }
  const isOpenable = (id: string) => {
    const m = getNotes(workspaceDoc).get(id)
    return Boolean(m && !readNote(m).trashedAt)
  }
  /** the Search screen's Cancel: back to where it was opened from */
  const cancelSearch = () => {
    if (!searching) return
    hideKeyboardIfTyping()
    setSearching(null)
    const { pane: was, noteId } = searching.from
    const back = noteId && isOpenable(noteId) ? noteId : null
    if (was === 'note' && back) {
      setFindOnOpen(null)
      setNav({ ...nav, noteId: back })
      setPane('note')
    } else setPane(was === 'note' ? 'list' : was)
  }
  /** go one step back (or forward) along the trail; false if there's nowhere to go */
  const step = (dir: 'back' | 'forward') => {
    const from = [...trail[dir]]
    const to = [...trail[dir === 'back' ? 'forward' : 'back']]
    let id: string | undefined
    while ((id = from.pop()) && !isOpenable(id));
    if (!id) {
      if (from.length !== trail[dir].length) setTrail(dir === 'back' ? { back: [], forward: to } : { back: to, forward: [] })
      return false
    }
    if (nav.noteId) to.push(nav.noteId)
    setTrail(dir === 'back' ? { back: from, forward: to } : { back: to, forward: from })
    setFindOnOpen(null)
    setNav({ ...nav, noteId: id })
    setPane('note')
    return true
  }
  // keyboard: ⌘[ and ⌘] (like Safari)
  const stepRef = useRef(step)
  stepRef.current = step
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      if (e.key === '[' && stepRef.current('back')) e.preventDefault()
      else if (e.key === ']' && stepRef.current('forward')) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // phones: which way screens slide (deeper: folders → notes → note)
  const depth = { folders: 0, list: 1, note: 2 } as const
  const lastPane = useRef(pane)
  const navDir = useRef<'fwd' | 'back'>('fwd')
  if (lastPane.current !== pane) {
    navDir.current = depth[pane] > depth[lastPane.current] ? 'fwd' : 'back'
    lastPane.current = pane
  }
  /** iPad / computer: the notes / Jobs column widened over the note area */
  const [listExpanded, setListExpanded] = useState(false)
  const sidebarInline = !narrow && wide && layout === 3
  const sidebarVisible = narrow ? pane === 'folders' : sidebarInline || overlay
  // computer / iPad, with the folders showing: the notes list can be put away on its own
  const [listHidden, setListHiddenState] = useState(() => safeLocalGet<{ v: boolean }>('nodaro.listHidden', { v: false }).v)
  const setListHidden = (v: boolean) => {
    setListHiddenState(v)
    safeLocalSet('nodaro.listHidden', { v })
  }
  const listAway = listHidden && sidebarInline
  const listVisible = narrow ? pane === 'list' : layout >= 2 && !listAway
  const editorVisible = narrow ? pane === 'note' : true

  /** Editor's sidebar button: cycle 3 → 2 → 1 → 3 columns (like Apple Notes). */
  const cyclePanels = () => {
    setOverlay(false)
    // the notes list put away: it comes back first
    if (listAway) return setListHidden(false)
    if (wide) setLayout(layout === 3 ? 2 : layout === 2 ? 1 : 3)
    else setLayout(layout >= 2 ? 1 : 2)
  }
  /**
   * Swipe in from the left edge: show the notes, then (swiping again) the
   * folders – or swipe right on the notes list. Swipe left on a panel to hide
   * them again. Phones: the edge swipe (or a swipe right on the list) goes back
   * a screen.
   */
  const openNext = () => {
    if (narrow) setPane(pane === 'note' && !(fromSearch && search.trim()) ? 'list' : 'folders')
    else if (listAway) setListHidden(false)
    else if (layout === 1) setLayout(2)
    else if (wide) setLayout(3)
    else setOverlay(true)
  }
  const closeOne = () => {
    if (narrow) return
    if (overlay) setOverlay(false)
    else if (sidebarInline) setLayout(2)
    else if (layout >= 2 && nav.noteId) setLayout(1)
  }
  /** the note is on screen, so the edge swipes walk the link trail first */
  const noteShown = Boolean(nav.noteId) && (narrow ? pane === 'note' : true)
  /** phones: the tab before or after the open one */
  const tabBeside = (dir: 1 | -1) => {
    const id = narrow ? besideTab(openTabs, nav.noteId, dir) : null
    return id && isOpenable(id) ? id : null
  }
  // phones: screens that follow the finger
  const [peek, setPeek] = useState<Pane | null>(null)
  const [instant, setInstant] = useState(false)
  // where a screen being pulled in starts (before the finger moves it: no flash in place)
  const peekStyle = (p: Pane): React.CSSProperties | undefined =>
    // (never the screen that's open: it would show off to the side)
    peek !== p || p === pane ? undefined : depth[p] > depth[pane] ? { transform: 'translateX(100%)', zIndex: 3 } : { transform: 'translateX(-28%)', opacity: 0.7, zIndex: 1 }
  // another screen opened: nothing is being pulled in any more
  useEffect(() => setPeek(null), [pane])
  useEffect(() => {
    if (!instant) return
    const t = setTimeout(() => setInstant(false), 60)
    return () => clearTimeout(t)
  }, [instant])
  // (not on the Search screen: there's no screen before or after it)
  usePaneSwipe(narrow && !searchShown, {
    current: () => pane,
    // (with a tab before this one, the left edge goes there: useEdgeTurns below)
    prev: () => (pane === 'note' ? (tabBeside(-1) ? null : fromSearch && search.trim() ? 'folders' : 'list') : pane === 'list' ? 'folders' : null),
    next: () => (pane === 'folders' ? 'list' : pane === 'list' && nav.noteId && isOpenable(nav.noteId) ? 'note' : null),
    linkBack: () => step('back'),
    begin: (p) => (setInstant(true), setPeek(p)),
    finish: (p) => {
      setInstant(true)
      if (p) setPane(p)
      setPeek(null)
    },
  })
  // iPad / computer: the columns follow the finger (sideDrag: which one, while it does)
  const [sideDrag, setSideDrag] = useState<{ col: Column; opening: boolean; before: { layout: 1 | 2 | 3; listHidden: boolean } } | null>(null)
  const sideDragRef = useRef(sideDrag)
  sideDragRef.current = sideDrag
  useSideSwipe(!narrow, {
    willOpen: () => (listAway || layout === 1 ? 'list' : wide && layout === 2 ? 'folders' : null),
    willClose: () => (overlay ? null : sidebarInline ? 'folders' : layout >= 2 && nav.noteId ? 'list' : null),
    open: openNext,
    close: closeOne,
    linkBack: () => noteShown && step('back'),
    begin: (col, opening) => setSideDrag({ col, opening, before: { layout, listHidden } }),
    end: (undo) => {
      // pulled in, then let go too soon: the columns as they were
      const d = sideDragRef.current
      if (undo && d) {
        setLayout(d.before.layout)
        setListHidden(d.before.listHidden)
      }
      // (a moment later: the column just shown or hidden mustn't slide again on its own)
      setTimeout(() => setSideDrag(null), 80)
    },
  })
  /** the column the finger moves: no slide of its own; one being pulled in starts out of sight */
  const sideStyle = (col: Column): React.CSSProperties | undefined => (sideDrag?.col === col && sideDrag.opening ? { marginLeft: 'calc(-1 * var(--pw))' } : undefined)

  /** Notes list's sidebar button: show/hide the folders. */
  const toggleFolders = () => {
    if (wide) setLayout(layout === 3 ? 2 : 3)
    else setOverlay(!overlay)
  }

  // ⌘K window: open it, and what it can do from anywhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const boardOf = useStore(board, (s) => s.target)
  const readingOf = useStore(reading, (s) => s)
  const presented = useStore(presenting, (s) => s.of)
  const filmOf = useStore(filming, (s) => s.folderId)
  const fieldsOpen = useStore(fieldsUi, (s) => s)
  const counting = useStore(countSettings, (s) => s.of)
  const packaging = useStore(packageAsk, (s) => s.ask)
  const reviewed = useStore(reviewing, (s) => s.ref)
  const study = useStore(studying, (s) => s)
  const marksOpen = useStore(marksPage, (s) => s.open)
  const libraryOpen = useStore(libraryPage, (s) => s.open)
  const hasLibrary = useHasLibrary()
  const booksOpen = useStore(booksPage, (s) => s.open)
  const picture = useStore(imageViewer, (s) => s.target)
  const shownFile = useStore(fileViewer, (s) => s.target)
  const refsOf = useStore(refsStore, (s) => s.open)
  // the chat beside the note: if that leaves the note too narrow, the folders (then the notes list)
  // step aside – and come back when the chat closes
  const chatOpen = useStore(askChat, (s) => Boolean(s.target || s.browsing))
  const roomForChat = useMedia(DOCK_MEDIA)
  const askSideLeft = useAskLeft()
  const chatDocked = chatOpen && roomForChat && !narrow
  // (kept across restarts: closed in the meantime, the columns still come back)
  const madeRoomFrom = useRef<1 | 2 | 3 | null>(safeLocalGet<{ v: 1 | 2 | 3 | null }>('nodaro.layoutBeforeChat', { v: null }).v)
  const roomFrom = (v: 1 | 2 | 3 | null) => {
    madeRoomFrom.current = v
    safeLocalSet('nodaro.layoutBeforeChat', { v })
  }
  useLayoutEffect(() => {
    if (!chatDocked) {
      if (madeRoomFrom.current !== null) setLayout(madeRoomFrom.current)
      if (madeRoomFrom.current !== null) roomFrom(null)
      return
    }
    // worked out from the columns' widths (measuring mid-animation would take away too much)
    const css = getComputedStyle(document.querySelector('.app') ?? document.documentElement)
    const px = (name: string, fallback: number) => parseFloat(css.getPropertyValue(name)) || fallback
    const cl = columnLayout.get()
    // the chat stacked at the left takes no room beside the note
    const chatW = columnOf(cl, 'chat') ? 0 : (document.querySelector('.ask-dock')?.getBoundingClientRect().width ?? 420)
    const shownAt = (p: PanelId, l: 1 | 2 | 3) => (p === 'folders' ? l >= 3 : p === 'notes' ? l >= 2 && !(listHidden && l === 3) : true)
    // each column at the left (stacked ones count once) that has something shown in it
    const noteW = (l: 1 | 2 | 3) =>
      innerWidth - chatW - cl.left.reduce((w, c) => (c.some((p) => shownAt(p, l)) ? w + (c.includes('notes') ? px('--list-w', 320) : px('--sidebar-w', 260)) : w), 0)
    let fit = layout
    while (fit > 1 && noteW(fit) < 460) fit = (fit - 1) as 1 | 2
    if (fit !== layout) {
      if (madeRoomFrom.current === null) roomFrom(layout)
      setLayout(fit)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatDocked])
  const showView = (view: View) => {
    closeBooks()
    closeMarks()
    closeLibrary()
    setSearching(null)
    setNav({ ...nav, view })
    if (listHidden) setListHidden(false)
    if (narrow) setPane('list')
    else if (layout === 1) setLayout(2)
  }
  // phones: the bar along the bottom (PhoneNav) – where you are, and its tabs
  const chatOn = useFeature('chat')
  const calibre = useStore(calibreOn, (s) => s.on)
  const chatOnScreen = useStore(askChat, (s) => s.browsing || Boolean(s.target && !s.hidden))
  const synced = isSyncConfigured()
  // (whether the server has a file library: the app has a place for it then)
  useEffect(checkLibrary, [synced])
  const runningAutos = useRunningAutomations()
  /** a phone's chat screen, put aside ("Back to chat" brings a chat back) */
  const closeChatScreen = () => (askChat.get().browsing ? stopBrowsing() : hideAskChat())
  // phones: after the last tab comes the chat or the workspace, whichever was on screen last
  // (without them in the bar, the swipes from the right edge don't bring them in either)
  const { places: bar, searches } = usePhonePlaces()
  const searchScope = useSearchScope()
  const wsHere = synced && wsOn && bar.includes('workspace')
  const chatHere = chatOn && (!synced || bar.includes('chats'))
  const chatComing = useStore(askChat, (s) => s.dragX !== null)
  const chatSeen = chatOnScreen && !chatComing
  useEffect(() => {
    if (narrow && (workspace === 'open' || chatSeen)) rememberPlace(workspace === 'open' ? 'workspace' : 'chat')
  }, [narrow, workspace, chatSeen])
  const nextPlace = () => (wsHere && (!chatHere || lastPlace() === 'workspace') ? 'workspace' : chatHere ? 'chat' : null)
  /** the workspace being pulled in: drawn, not open yet */
  const [wsPeek, setWsPeek] = useState(false)
  /** the list of chats was showing when the workspace came over it: back to that, not to a chat */
  const chatsListed = useRef(false)
  useEffect(() => {
    if (workspace !== 'open') chatsListed.current = false
  }, [workspace])
  useEdgeTurns(narrow, (edge, on) => {
    if (on === 'note') {
      // (a note reached through a link: the left edge goes back along the links first)
      if (edge === 'left' && trail.back.some(isOpenable)) return null
      const dir = edge === 'left' ? -1 : 1
      const id = tabBeside(dir)
      if (id) return tabTurn(dir, readNote(getNotes(workspaceDoc).get(id)!).title || 'Untitled', () => openNote(id))
      if (edge === 'left' || nextPlace() !== 'workspace') return null // the notes list, or the chat: their own swipes
    }
    if (edge === 'left') return null
    if (on !== 'workspace')
      return wsHere
        ? placeTurn('workspace', () => setWsPeek(true), (go) => {
            setWsPeek(false)
            if (!go) return
            hideKeyboardIfTyping()
            if (on === 'chat') {
              chatsListed.current = askChat.get().browsing
              closeAskChat()
            }
            setWorkspace('open')
          })
        : null
    if (!chatHere) return null
    const { target, hidden, browsing } = askChat.get()
    return placeTurn(
      'chat',
      () => askChat.set({ target: target ?? lastChatTarget() ?? ALL_NOTES, hidden: false, browsing: browsing || chatsListed.current, dragX: innerWidth }),
      (go) => {
        if (!go) return askChat.set({ target, hidden, browsing, dragX: null })
        chatsListed.current = false
        askChat.set({ dragX: null })
        setWorkspace('closed')
      },
    )
  })
  /** the bar's own tab for what the list shows (Tasks, the calendar, a folder…), if it has one */
  const tabOf = (v: View): PlaceId | null => {
    const id: PlaceId | null = v.kind === 'tasks' || v.kind === 'jobs' || v.kind === 'archive' ? v.kind : v.kind === 'due' ? 'calendar' : v.kind === 'folder' ? `folder:${v.folderId}` : null
    return id && bar.includes(id) ? id : null
  }
  const viewTab = tabOf(nav.view)
  /** the notes view to go back to from those */
  const notesView = useRef<View>(viewTab ? { kind: 'all' } : nav.view)
  if (!viewTab) notesView.current = nav.view
  /** the saved search in the bar that the Search screen shows */
  const searchTab = searches.find((s) => s.query === searching?.query && bar.includes(`search:${s.id}`) && [...s.folders].sort().join() === [...searchScope].sort().join())
  /** today's note has a tab, and is on screen (or under the Search screen) */
  const onToday = bar.includes('today') && note?.daily === isoDate(new Date()) && (pane === 'note' || searching?.from.pane === 'note')
  const phoneTab: PlaceId =
    workspace === 'open'
      ? 'workspace'
      : chatOnScreen
        ? 'chats'
        : searchShown || (pane === 'folders' && search.trim())
          ? searchTab
            ? `search:${searchTab.id}`
            : 'search'
          : pane === 'note' && onToday
            ? 'today'
            : viewTab && pane !== 'folders'
              ? viewTab
              : 'notes'
  const toTop = () => {
    holdCaretScroll()
    document.querySelector('.app .panel:not(.panel-exit) :is(.notes, .folders, .editor-scroll)')?.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const onPhoneTab = (t: PlaceId) => {
    // the chat covers the screen on a phone: any other tab puts it aside
    if (t !== 'chats' && chatOnScreen) closeChatScreen()
    // from the Search screen, Notes is its Cancel: back to where you were (unless that was another tab's)
    if (t === 'notes' && searchShown && !chatOnScreen && !viewTab && !onToday) return cancelSearch()
    const folder = placeFolder(t)
    const view: View | null = t === 'tasks' || t === 'jobs' || t === 'archive' ? { kind: t } : t === 'calendar' ? { kind: 'due' } : folder ? { kind: 'folder', folderId: folder } : null
    const saved = searches.find((s) => s.id === placeSearch(t))
    // (Chats, the workspace, Books and Flash cards only cover the screen: the search is still there after them)
    if (t === 'notes' || t === 'today' || view) setSearching(null)
    if (t === 'notes') {
      if (phoneTab === 'notes' && !chatOnScreen) {
        // again: up a level (note → its list → the folders), then to the top
        if (pane === 'note') setPane(fromSearch && search.trim() ? 'folders' : 'list')
        else if (pane === 'list') setPane('folders')
        else toTop()
        return
      }
      if (search.trim()) setSearch('')
      if (viewTab || onToday) showView(tabOf(notesView.current) ? { kind: 'all' } : notesView.current) // (a folder may have got its own tab since)
      else if (pane === 'folders' && search.trim()) setPane(nav.noteId ? 'note' : 'list')
    } else if (view) {
      if (phoneTab === t && !chatOnScreen) return pane === 'note' ? setPane('list') : toTop()
      showView(view)
    } else if (t === 'today') {
      if (phoneTab === t && !chatOnScreen) return toTop()
      void showToday((id) => appRef.current.openNote(id)) // (it can take a moment: from where you are by then)
    } else if (t === 'books') {
      closeMarks()
      closeLibrary()
      showBooks()
    } else if (t === 'highlights') {
      closeLibrary()
      showMarks()
    } else if (t === 'library') {
      closeBooks()
      closeMarks()
      showLibrary()
    } else if (t === 'flashcards') {
      openStudy()
    } else if (saved) {
      setSearchFolders(saved.folders)
      openSearch(saved.query)
    } else if (t === 'search') {
      // drawn and focused in the tap itself, or iOS won't show the keyboard
      flushSync(() => openSearch())
      searchScreen.current?.focus()
    } else if (t === 'chats') {
      if (!chatOnScreen) browseChats()
    } else if (t === 'workspace') {
      if (runningAutos.length === 1) watchAutomation(runningAutos[0])
      else setWorkspace('open')
    }
  }
  // the Saved for later list, in Tasks › AI (a workspace or chat over the notes steps aside)
  const showSaved = () => {
    safeLocalSet('nodaro.tasksState', 'ai')
    if (workspace === 'open' && !wsDocked) setWorkspace('hidden')
    if (narrow && chatOnScreen) closeChatScreen()
    showView({ kind: 'tasks' })
    window.dispatchEvent(new Event('nodaro:ai-queue'))
  }
  const appRef = useRef({ showSaved, nav, showView, openNote, showSearch, setTheme: (t: 'light' | 'dark' | 'system') => settings.set({ theme: t }) })
  appRef.current = { showSaved, nav, showView, openNote, showSearch, setTheme: (t) => settings.set({ theme: t }) }
  useEffect(() => {
    if (!linkedFolder || !ws.loaded) return
    let active = true
    const open = (expired = false) => {
      if (!active) return true
      const folder = getWorkspace().folders.find((f) => f.id === linkedFolder)
      if (!folder && !expired && isSyncConfigured() && !sync.workspace.synced) return false
      active = false
      setLinkedFolder(null)
      if (!folder || folder.trashedAt) showToast('That folder is unavailable')
      else {
        closeReading()
        closeStudy()
        appRef.current.showView({ kind: 'folder', folderId: linkedFolder })
      }
      return true
    }
    if (open()) return
    const stop = syncStatus.subscribe(() => queueMicrotask(open))
    const timer = setTimeout(() => open(true), 10_000)
    return () => {
      active = false
      stop()
      clearTimeout(timer)
    }
  }, [linkedFolder, ws.loaded, ws.folders])
  // the buttons on "job finished" messages
  const tabRef = useRef({ openInTab, openBesideNote, closeNoteTab, narrow, noteId: nav.noteId })
  tabRef.current = { openInTab, openBesideNote, closeNoteTab, narrow, noteId: nav.noteId }
  useEffect(
    () =>
      setTabOpener({
        inTab: (id) => tabRef.current.openInTab(id),
        beside: (id) => tabRef.current.openBesideNote(id),
        canBeside: () => !tabRef.current.narrow,
      }),
    [],
  )
  // ⌘K, and Ctrl+Tab / Ctrl+Shift+Tab (where the browser lets it through: the app, mostly)
  useEffect(() => {
    const go = (dir: 1 | -1) => {
      const id = nextTab(tabsStore.get(), tabRef.current.noteId, dir)
      if (id) appRef.current.openNote(id)
      return Boolean(id)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab' && go(e.shiftKey ? -1 : 1)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    const T = 'Tabs'
    const cmds: Command[] = []
    const many = openTabs.ids.length > 1
    const go = (dir: 1 | -1) => {
      const to = nextTab(tabsStore.get(), tabRef.current.noteId, dir)
      if (to) appRef.current.openNote(to)
    }
    if (nav.noteId) {
      const id = nav.noteId
      if (many) {
        cmds.push(
          { id: 'tab-next', label: 'Next tab', section: T, shortcut: '⌃Tab', keywords: 'switch note', run: () => go(1) },
          { id: 'tab-prev', label: 'Previous tab', section: T, shortcut: '⌃⇧Tab', keywords: 'switch note', run: () => go(-1) },
          ...(openTabs.ids[0] === id ? [] : [{ id: 'tab-left', label: 'Move this tab left', section: T, keywords: 'order sort reorder', run: () => moveTabBy(id, -1) }]),
          ...(openTabs.ids[openTabs.ids.length - 1] === id ? [] : [{ id: 'tab-right', label: 'Move this tab right', section: T, keywords: 'order sort reorder', run: () => moveTabBy(id, 1) }]),
          { id: 'tab-close', label: 'Close this tab', section: T, keywords: 'note', run: () => tabRef.current.closeNoteTab(id) },
        )
      }
    }
    if (openTabs.side && !narrow) {
      const side = openTabs.side
      cmds.push(
        { id: 'side-swap', label: 'Swap the two notes side by side', section: T, keywords: 'split switch', run: () => appRef.current.openNote(side) },
        { id: 'side-close', label: 'Close the second note', section: T, keywords: 'split side by side beside', run: () => setSide(null) },
        ...(['right', 'left', 'below', 'above'] as SplitPlace[])
          .filter((p) => p !== splitLayout.place)
          .map((p) => ({ id: `side-${p}`, label: `Put the second note ${p === 'right' || p === 'left' ? `on the ${p}` : p}`, section: T, keywords: 'split layout stack side by side', run: () => setSplit({ place: p }) })),
      )
    }
    return registerCommands('tabs', cmds)
  }, [openTabs, nav.noteId, narrow, splitLayout.place])
  // a controller, and the keyboard without a mouse (lib/controller, lib/keyboardNav)
  const helpOpen = useStore(controlsHelp, (s) => s.open)
  /** the next or previous tab, when more than one is open; else the note after or before this one in its list */
  const stepNote = (dir: 1 | -1, list = false) => {
    const to = (list ? null : nextTab(tabsStore.get(), nav.noteId, dir)) ?? noteBesideInList(nav.noteId, dir)
    if (to) openNote(to)
    else showToast(dir === 1 ? 'That was the last note in the list' : 'That was the first note in the list')
  }
  const padBack = () => {
    if (narrow && chatOnScreen) return closeChatScreen()
    if (searchShown) return cancelSearch()
    if (backTo.length && noteShown) return goBackTo()
    if (narrow) return pane === 'folders' ? undefined : pane === 'note' && step('back') ? undefined : openNext()
    if (ringIn('.panel-sidebar')) return
    if (ringIn('.panel-list')) return void toList('.panel-sidebar')
    if (step('back')) return
    // out of the note: onto its list, brought back if it was put away
    if (toList() || toList('.panel-sidebar')) return
    openNext()
    setTimeout(() => toList(), 320)
  }
  const inputRef = useRef({ stepNote, padBack, cyclePanels, openNext, narrow, noteShown })
  inputRef.current = { stepNote, padBack, cyclePanels, openNext, narrow, noteShown }
  useEffect(() => {
    const stop = [
      startAnnouncer(),
      startKeyboardNav(),
      startController(),
      setPadApp({
        back: () => inputRef.current.padBack(),
        step: (dir) => inputRef.current.stepNote(dir),
        contents: () => (inputRef.current.narrow ? inputRef.current.openNext() : inputRef.current.cyclePanels()),
        besideList: () => !inputRef.current.narrow && inputRef.current.noteShown,
      }),
    ]
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !/^Page(Up|Down)$/.test(e.key) || topLayer()) return
      e.preventDefault()
      inputRef.current.stepNote(e.key === 'PageDown' ? 1 : -1, true)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      stop.forEach((f) => f())
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  useEffect(() => {
    const go = () => appRef.current.showSaved()
    window.addEventListener(SHOW_SAVED, go)
    return () => window.removeEventListener(SHOW_SAVED, go)
  }, [])
  useEffect(() => setJobNavigator({ openNote: (id) => appRef.current.openNote(id), showJobs: () => appRef.current.showView({ kind: 'jobs' }) }), [])
  const templatesKey = ws.notes.filter((n) => n.template && !n.trashedAt).map((n) => `${n.id}:${n.title}`).join('|')
  // (not those in a locked folder)
  const projects = isSyncConfigured() ? ws.activeFolders.filter((f) => !f.trashedAt && f.project && !f.project.off && !access.lockedFolder(f.id)) : []
  const inOrder = ws.activeFolders.filter((f) => !f.trashedAt && f.ordered && !access.lockedFolder(f.id))
  const inOrderKey = inOrder.map((f) => `${f.id}:${f.name}:${Boolean(videoOf(f))}`).join('|')
  const projectsKey = projects.map((f) => `${f.id}:${f.name}`).join('|')
  const openNoteMeta = note && !note.trashedAt ? note : null
  const openArchived = Boolean(openNoteMeta && ws.archivedNotes.some((n) => n.id === openNoteMeta.id))
  useEffect(() => {
    const a = () => appRef.current
    const G = 'Go to'
    const N = 'Notes'
    const folderNow = () => (a().nav.view.kind === 'folder' ? (a().nav.view as { folderId: string }).folderId : null)
    const commands: Command[] = [
      { id: 'new-note', label: 'New note', section: N, keywords: 'create add', run: () => a().openNote(createNote(workspaceDoc, { folderId: folderNow() })) },
      { id: 'ask-chat', feature: 'chat', label: 'Ask your notes (chat)', section: N, keywords: 'question ai chat answer', run: () => openAskChat(ALL_NOTES) },
      { id: 'chat-toggle', feature: 'chat', label: 'Show or hide the chat', section: N, keywords: 'ask ai panel side', run: () => toggleAskChat(null) },
      // stacked columns (lib/columns): the same moves as dragging a column's header, undoable
      { id: 'cols-folders', label: 'Stack the folders above the notes list', section: N, keywords: 'columns layout panels split cramped', run: () => moveColumns(stackPanel(columnLayout.get(), 'folders', 'notes', 'above'), 'Folders and Notes share a column now') },
      { id: 'cols-chat', feature: 'chat', label: 'Stack the chat under the notes list', section: N, keywords: 'columns layout panels split cramped ask', run: () => moveColumns(stackPanel(columnLayout.get(), 'chat', 'notes', 'below'), 'The chat is under the notes list now') },
      { id: 'cols-reset', label: 'Put the columns side by side again', section: N, keywords: 'columns layout panels unstack reset', run: () => moveColumns(DEFAULT_LAYOUT, 'The columns are side by side again') },
      { id: 'chats', feature: 'chat', label: 'All chats', section: N, keywords: 'ask ai history conversations', run: () => browseChats() },
      { id: 'new-meeting', feature: 'meetings', label: 'New meeting', section: N, keywords: 'record minutes agenda action items', run: () => void startMeeting(folderNow()).then((id) => a().openNote(id), (e: Error) => showToast(e.message)) },
      {
        id: 'new-folder',
        label: 'New folder',
        section: N,
        run: () => {
          const name = prompt('Folder name', 'New folder')
          if (name) a().showView({ kind: 'folder', folderId: createFolder(workspaceDoc, { name }) })
        },
      },
      // (as shown: an encrypted one by its title, and only while its folder is unlocked)
      ...getWorkspace().notes
        .filter((n) => n.template && !n.trashedAt)
        .map((t) => ({ id: `tpl-${t.id}`, label: `New note from template: ${t.title || 'Untitled'}`, section: N, run: () => void newNoteFromTemplate(t.id, folderNow()).then((id) => a().openNote(id), (e: Error) => showToast(e.message)) })),
      { id: 'import', label: 'Import or paste…', section: N, keywords: 'paste clipboard text markdown csv table file document drop', run: () => setWebImport({ folderId: folderNow(), startOn: { tab: 'auto' } }) },
      { id: 'web-import', label: 'Import a web page…', section: N, keywords: 'website url guide manual article download save link', run: () => setWebImport({ folderId: folderNow(), startOn: { tab: 'web' } }) },
      ...(calibre ? [{ id: 'calibre', label: 'Browse your Calibre library…', section: N, keywords: 'books ebooks epub import calibre-web opds', run: () => setWebImport({ folderId: folderNow(), startOn: { tab: 'calibre' as const } }) }] : []),
      { id: 'recipe-photos', feature: 'recipes', label: 'Recipe from photos…', section: N, keywords: 'hello fresh meal kit card cookbook scan picture camera', run: () => setWebImport({ folderId: folderNow(), startOn: { tab: 'photos', kind: 'recipe' } }) },
      { id: 'photo-pages', label: 'Import photos of pages…', section: N, keywords: 'handwriting book page printed directions trail hike route scan picture camera ocr', run: () => setWebImport({ folderId: folderNow(), startOn: { tab: 'photos' } }) },
      { id: 'today', feature: 'daily', label: 'Today’s note', section: G, keywords: 'daily note journal diary agenda due today', run: () => void showToday((id) => a().openNote(id)) },
      { id: 'all', label: 'All Notes', section: G, run: () => a().showView({ kind: 'all' }) },
      { id: 'unfiled', label: 'Not in a folder', section: G, run: () => a().showView({ kind: 'unfiled' }) },
      { id: 'jobs', label: 'Jobs (AI and processing)', section: G, keywords: 'queue ai running tasks progress', run: () => a().showView({ kind: 'jobs' }) },
      { id: 'tasks', label: 'Tasks', section: G, keywords: 'to-dos todo checklist all', run: () => a().showView({ kind: 'tasks' }) },
      { id: 'study', feature: 'flashcards', label: 'Study flash cards', section: G, keywords: 'due cards decks learn review spaced repetition anki', run: () => openStudy() },
      { id: 'books', label: 'Books', section: G, keywords: 'library shelf ebooks epub kindle covers reading progress finished calibre', run: () => (closeMarks(), closeLibrary(), showBooks()) },
      { id: 'marks', label: 'Highlights & words', section: G, keywords: 'highlighted passages quotes vocabulary vocab saved words dictionary learn remember recall summary', run: () => (closeLibrary(), showMarks()) },
      ...(hasLibrary ? [{ id: 'library', label: 'File library', section: G, keywords: 'as-builts asbuilts drawings plans sheets scans folder server documents records archive search', run: () => (closeBooks(), closeMarks(), showLibrary()) }] : []),
      { id: 'newspaper', label: 'Newspaper…', section: G, keywords: 'news rss feeds blogs articles daily', run: () => (setSettingsAt('Newspaper'), setSettingsOpen('data')) },
      // (each project's board; only folders made a project have one)
      ...projects.map((f) => ({ id: `board-${f.id}`, label: `Board: ${f.name}`, section: G, keywords: 'kanban project management cards columns doing waiting plan', run: () => openBoard({ folderId: f.id }) })),
      ...projects.map((f) => ({ id: `flow-${f.id}`, label: `Flow: ${f.name}`, section: G, keywords: 'nodes graph dependencies waiting blocked links after project management plan', run: () => openBoard({ folderId: f.id }, 'flow') })),
      ...projects.filter((f) => hasTimeline(ws.folders, f.id)).map((f) => ({ id: `timeline-${f.id}`, label: `Timeline: ${f.name}`, section: G, keywords: 'gantt project management schedule dates plan start due after', run: () => openBoard({ folderId: f.id }, 'timeline') })),
      ...ws.activeFolders.filter((f) => !f.trashedAt && f.fields.some((d) => !d.off) && !access.lockedFolder(f.id)).map((f) => ({ id: `table-${f.id}`, label: `Table: ${f.name}`, section: G, keywords: 'fields columns database sort filter spreadsheet', run: () => openTable(f.id) })),
      // (folders whose notes are read in order)
      ...inOrder.map((f) => ({ id: `read-${f.id}`, label: `Read as one page: ${f.name}`, section: G, keywords: 'in order book chapters song script export', run: () => openReading(f.id) })),
      ...inOrder.filter((f) => videoOf(f)).map((f) => ({ id: `video-${f.id}`, feature: 'video' as const, label: `Scenes and video: ${f.name}`, section: G, keywords: 'film movie clip make generate scene join', run: () => openVideo(f.id) })),
      {
        id: 'ai-queue',
        label: 'AI queue',
        section: G,
        keywords: 'ready for ai queued running waiting question agents automations start now',
        run: () => (safeLocalSet('nodaro.tasksState', 'ai'), a().showView({ kind: 'tasks' }), window.dispatchEvent(new Event('nodaro:ai-queue'))),
      },
      {
        id: 'saved-later',
        label: 'Saved for later',
        section: G,
        keywords: 'ai queue put aside postponed waiting on you list',
        run: () => {
          showSavedForLater()
          const q = aiQueueStore.get().q
          if (q && !q.items.some((t) => t.later)) showToast('Nothing is saved for later')
        },
      },
      { id: 'due', label: 'Calendar', section: G, keywords: 'due items reminders deadlines calendar month week days daily notes', run: () => a().showView({ kind: 'due' }) },
      { id: 'templates', label: 'Templates', section: G, run: () => a().showView({ kind: 'templates' }) },
      { id: 'archive', label: 'Archive', section: G, keywords: 'archived old done put away stored retrieve', run: () => a().showView({ kind: 'archive' }) },
      { id: 'trash', label: 'Recently Deleted', section: G, keywords: 'trash bin', run: () => a().showView({ kind: 'trash' }) },
      { id: 'tips', label: 'Show the tips again', section: 'App', keywords: 'help tour welcome how', run: () => setTourOpen(true) },
      { id: 'guide', label: 'What your server can do', section: 'App', keywords: 'help guide features tour welcome extras getting started', run: () => setGuideOpen(true) },
      { id: 'workspace', feature: 'workspace', label: 'Workspace: projects, code and terminals', section: 'App', keywords: 'project code files git terminal claude ide repository github', shortcut: 'Ctrl+`', run: () => setWorkspace('open') },
      // where the workspace sits (lib/workspaceLayout): the same moves as dragging its top bar or its side panel's tabs
      ...(['right', 'left', 'bottom'] as WsPlace[]).map((place) => ({
        id: `ws-place-${place}`,
        feature: 'workspace' as const,
        label: PLACE_TEXT[place],
        section: 'App',
        keywords: 'workspace dock move beside side by side layout terminal panel',
        run: () => (moveWorkspace({ docked: true, place }, `${PLACE_TEXT[place]} now`), setWorkspace('open')),
      })),
      { id: 'ws-full', feature: 'workspace', label: 'Workspace full screen, over the notes', section: 'App', keywords: 'workspace undock maximize layout', run: () => (moveWorkspace({ docked: false }, 'The workspace is over the notes now'), setWorkspace('open')) },
      ...(['left', 'right', 'top', 'bottom'] as WsSide[]).map((side) => ({
        id: `ws-side-${side}`,
        feature: 'workspace' as const,
        label: `Workspace: ${SIDE_TEXT[side]}`,
        section: 'App',
        keywords: 'workspace files git notes auto panel layout move above below terminal tabs',
        run: () => (moveWorkspace({ side }, `${SIDE_TEXT[side]} now`), setWorkspace('open')),
      })),
      { id: 'terminal', feature: 'workspace', label: 'Terminal on the server', section: 'App', keywords: 'shell ssh console command line claude bash', run: () => setTerminalOpen(true) },
      { id: 'features', label: 'Turn features on or off…', section: 'App', keywords: 'hide remove simplify meetings 3d recipes workspace chat flash cards trackers menu sidebar', run: () => setSettingsOpen('general') },
      { id: 'bottom-bar', label: 'Choose what’s in the bottom bar (phones)', section: 'App', keywords: 'customize navbar navigation tab bar toolbar places order', run: customizeBar },
      { id: 'settings', label: 'Settings', section: 'App', keywords: 'preferences server backups devices export import', run: () => setSettingsOpen(true) },
      ...SETTINGS_TABS.map((t) => ({
        id: `settings-${t.id}`,
        label: `Settings › ${t.advanced ? 'Advanced › ' : ''}${t.label}`,
        section: 'App',
        keywords: `preferences ${t.blurb} ${SETTINGS_ENTRIES.filter((e) => e.tab === t.id)
          .map((e) => `${e.title ?? ''} ${e.keywords}`)
          .join(' ')}`,
        run: () => setSettingsOpen(t.id),
      })),
      { id: 'theme-light', label: 'Light appearance', section: 'App', keywords: 'theme', run: () => a().setTheme('light') },
      { id: 'theme-dark', label: 'Dark appearance', section: 'App', keywords: 'theme night', run: () => a().setTheme('dark') },
      { id: 'width-readable', label: 'Readable note width', section: 'App', keywords: 'narrow width layout', run: () => settings.set({ noteWidth: 'readable' }) },
      { id: 'width-wide', label: 'Wide note width', section: 'App', keywords: 'wider width layout', run: () => settings.set({ noteWidth: 'wide' }) },
      { id: 'ask-left', feature: 'chat', label: 'Ask chat on the left of the note', section: 'App', keywords: 'side panel right handed layout move', run: () => settings.set({ askSide: 'left' }) },
      { id: 'ask-right', feature: 'chat', label: 'Ask chat on the right of the note', section: 'App', keywords: 'side panel left handed layout move', run: () => settings.set({ askSide: 'right' }) },
      { id: 'width-full', label: 'Full note width', section: 'App', keywords: 'wider width layout fill', run: () => settings.set({ noteWidth: 'full' }) },
      { id: 'theme-system', label: 'Match system appearance', section: 'App', keywords: 'theme auto', run: () => a().setTheme('system') },
      { id: 'theme-recon-dark', label: 'Recon Dark theme', section: 'App', keywords: 'theme dark colors yellow warm', run: () => settings.set({ darkTheme: 'recon' }) },
      { id: 'theme-nodaro-dark', label: 'Nodaro Dark theme', section: 'App', keywords: 'theme dark colors navy gold blue', run: () => settings.set({ darkTheme: 'nodaro' }) },
      { id: 'note-next', label: 'Next note in the list', section: G, shortcut: '⌥PgDn', keywords: 'switch down after', run: () => inputRef.current.stepNote(1, true) },
      { id: 'note-prev', label: 'Previous note in the list', section: G, shortcut: '⌥PgUp', keywords: 'switch up before', run: () => inputRef.current.stepNote(-1, true) },
      { id: 'text-larger', label: 'Larger text in notes', section: 'App', keywords: 'zoom in font size bigger accessibility', run: () => stepTextSize(1) },
      { id: 'text-smaller', label: 'Smaller text in notes', section: 'App', keywords: 'zoom out font size accessibility', run: () => stepTextSize(-1) },
      { id: 'controls', label: 'Keyboard and controller', section: 'App', shortcut: '?', keywords: 'shortcuts keys gamepad joystick buttons xbox playstation accessibility help', run: () => controlsHelp.set({ open: true }) },
      { id: 'back', label: 'Back to the previous note', section: G, shortcut: '⌘[', run: () => void stepRef.current('back') },
      { id: 'forward', label: 'Forward', section: G, shortcut: '⌘]', run: () => void stepRef.current('forward') },
    ]
    const vf = folderNow()
    if (vf) {
      const kept = isKeptOffline(vf)
      if (kept !== 'parent')
        commands.push({ id: 'offline', label: kept ? 'Stop keeping this folder offline' : 'Keep this folder offline on this device', section: N, keywords: 'download', run: () => setKeepOffline(vf, !kept) })
    }
    if (openNoteMeta) {
      const id = openNoteMeta.id
      commands.push(
        { id: 'pin', label: openNoteMeta.pinned ? 'Unpin this note' : 'Pin this note', section: 'This note', keywords: 'top', run: () => pinNotes([id], !openNoteMeta.pinned) },
        { id: 'move', label: 'Move this note to…', section: 'This note', keywords: 'folder', run: () => setMoving({ kind: 'note', id }) },
        ...(getWorkspace().archivedNotes.some((n) => n.id === id)
          ? []
          : [{ id: 'archive-note', label: 'Archive this note', section: 'This note', keywords: 'put away store done', run: () => archiveNotes([id]) }]),
        { id: 'delete', label: 'Delete this note', section: 'This note', keywords: 'trash remove', run: () => trashNotes([id]) },
      )
    }
    return registerCommands('app', commands)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templatesKey, projectsKey, inOrderKey, calibre, hasLibrary, nav.view, openNoteMeta?.id, openNoteMeta?.pinned, openArchived])

  // the columns at the left of the note: the folders and the notes list, side by side or stacked
  // (lib/columns); the chat can be stacked in with them. Phones: always the usual screens.
  const cols = useColumnLayout()
  const colLayout = narrow ? DEFAULT_LAYOUT : cols
  const [chatSlot, setChatSlot] = useState<HTMLElement | null>(null)
  const foldersStacked = !narrow && isStacked(colLayout, 'folders')
  // stacked folders show in their column when called up, not floating over the notes
  const floatFolders = overlay && !sidebarInline && !foldersStacked
  const panelEl = (p: PanelId) => {
    const stacked = !narrow && isStacked(colLayout, p)
    if (p === 'chat') return <div key="chat" className="stack-chat-slot" ref={setChatSlot} />
    if (p === 'folders')
      return (
        <Panel
          key="folders"
          show={sidebarVisible || peek === 'folders'}
          mode={narrow ? 'push' : (overlay && !sidebarInline) || stacked ? 'none' : 'side'}
          dir={navDir.current}
          className="panel-sidebar"
          instant={narrow ? instant || peek !== null : sideDrag !== null}
          style={narrow ? peekStyle('folders') : stacked ? undefined : sideStyle('folders')}
        >
          {floatFolders && <div className="sidebar-backdrop" onClick={() => setOverlay(false)} />}
          <Sidebar
            phone={narrow}
            overlay={floatFolders}
            view={nav.view}
            onView={(view) => {
              setNav({ ...nav, view })
              if (narrow) setPane('list')
              else if (overlay) setOverlay(false)
              if (!narrow && layout === 1) setLayout(2)
              // choosing a folder brings its notes back
              if (listHidden) setListHidden(false)
            }}
            onClose={narrow ? undefined : () => (overlay ? setOverlay(false) : setLayout(2))}
            onSettings={(tab) => setSettingsOpen(tab ?? true)}
            onCommands={() => setPaletteOpen(true)}
            onMoveFolder={(id) => setMoving({ kind: 'folder', id })}
            search={search}
            onSearch={setSearch}
            activeNoteId={nav.noteId}
            onOpenResult={(id, findText) => {
              // the note opens with its find bar on the match
              openNote(id, findText ?? search)
              if (overlay && !sidebarInline) setOverlay(false)
            }}
          />
          {!narrow && !floatFolders && !stacked && <ColumnResizer name="--sidebar-w" label="folders" />}
        </Panel>
    )
    return (
        <Panel key="notes" show={listVisible || peek === 'list'} mode={narrow ? 'push' : stacked ? 'none' : 'side'} dir={navDir.current} className="panel-list" instant={narrow ? instant || peek !== null : sideDrag !== null} style={narrow ? peekStyle('list') : stacked ? undefined : sideStyle('list')}>
          <div className="list-col">
            {nav.view.kind === 'jobs' ? (
              <Suspense fallback={null}>
              <JobsPanel
                onOpenNote={openNote}
                onBack={narrow ? () => setPane('folders') : undefined}
                onToggleFolders={!narrow && !sidebarInline ? toggleFolders : undefined}
                onHide={sidebarInline ? () => setListHidden(true) : undefined}
                expanded={listExpanded}
                onToggleExpand={narrow ? undefined : () => setListExpanded(!listExpanded)}
              />
              </Suspense>
            ) : (
            <NoteList
              view={nav.view}
              noteId={nav.noteId}
              onOpen={openNote}
              onBack={narrow ? () => setPane('folders') : undefined}
              onToggleFolders={!narrow && !sidebarInline ? toggleFolders : undefined}
              onHide={sidebarInline ? () => setListHidden(true) : undefined}
              expanded={listExpanded}
              onToggleExpand={narrow ? undefined : () => setListExpanded(!listExpanded)}
              onMoveNote={(id) => setMoving({ kind: 'note', id })}
              onMoveNotes={(ids) => setMoving({ kind: 'notes', ids })}
              onOpenFolder={(folderId) => showView({ kind: 'folder', folderId })}
              onOpenArchive={() => showView({ kind: 'archive' })}
              onMoveFolder={(id) => setMoving({ kind: 'folder', id })}
              narrow={narrow}
            />
            )}
          </div>
          {!narrow && !listExpanded && !stacked && <ColumnResizer name="--list-w" label="notes list" />}
        </Panel>
    )
  }
  const paneShown = (p: PanelId) => (p === 'folders' ? sidebarVisible || peek === 'folders' : p === 'notes' ? listVisible || peek === 'list' : chatDocked)
  const leftColumns = colLayout.left.map((c) =>
    c.length === 1 ? (
      <Fragment key={c[0]}>{panelEl(c[0])}</Fragment>
    ) : (
      <StackColumn key={c.join('+')} panels={c} render={panelEl} shown={paneShown} expanded={listExpanded && listVisible} resizable={!narrow} />
    ),
  )

  // the chat: beside the note on a big screen (or over it, on a phone) – on the note's right, or
  // its left (Settings › Appearance), leaving the other side free for whatever sits there
  const askLeft = askSideLeft && !narrow
  const askHost = (
    <AskChatHost
      onOpen={followLink}
      onShowFolder={(folderId) => showView({ kind: 'folder', folderId })}
      current={note && nav.noteId && !note.trashedAt ? { noteId: nav.noteId, title: note.title, folderId: note.folderId ?? null } : null}
      swipeOpens={noteShown && editorVisible && !noteLockedBy && (!narrow || (workspace !== 'open' && !tabBeside(1) && nextPlace() === 'chat'))}
      slot={!narrow && columnOf(colLayout, 'chat') ? chatSlot : null}
    />
  )

  // more than one note open (lib/noteTabs): the tabs under the toolbar, a second note beside or under
  const sideShown = Boolean(!narrow && openTabs.side && nav.noteId && openTabs.side !== nav.noteId && editorVisible)
  const backFromNote = narrow ? () => setPane(fromSearch && search.trim() ? 'folders' : 'list') : undefined
  const noteTabsBar =
    openTabs.ids.length > 1 ? <NoteTabs ids={openTabs.ids} current={nav.noteId} onOpen={(id) => openNote(id)} onClose={closeNoteTab} onBeside={narrow ? undefined : openBesideNote} /> : null
  return (
    <div className={`app${narrow ? ' narrow' : ''}${wide ? ' wide' : ''}${wsDocked ? ` ws-docked ws-at-${wsPlace}` : ''}${!narrow && listExpanded && listVisible ? ' list-expanded' : ''}${!narrow && hasStacks(colLayout) ? ' stacked-cols' : ''}`} style={narrow ? undefined : columnWidths}>
      {leftColumns}
      {askLeft && askHost}
      <Panel show={editorVisible || peek === 'note'} mode={narrow ? 'push' : 'none'} dir={navDir.current} className="panel-editor" instant={narrow && (instant || peek !== null)} style={peekStyle('note')}>
        <div className={`note-split split-${splitLayout.place}${sideShown ? ' split-on' : ''}`} style={{ '--side-size': splitLayout.size } as React.CSSProperties}>
        <main className="editor-col note-main">
          {noteTabsBar && !(noteDoc?.ready && nav.noteId && Editor && !noteLockedBy) && noteTabsBar}
          {noteLockedBy ? (
            <LockedScreen folderId={noteLockedBy} what="note" />
          ) : noteDoc?.ready && nav.noteId ? (
            !Editor ? (
              <NoteOpening key={nav.noteId} onBack={backFromNote} onShowNotes={!narrow && layout === 1 ? () => setLayout(wide ? 3 : 2) : undefined} />
            ) : (
            <Editor.NoteEditor
              key={nav.noteId}
              noteId={nav.noteId}
              doc={noteDoc.doc}
              header={noteTabsBar}
              folderId={note?.folderId ?? null}
              onOpenNote={openNote}
              onFollowLink={followFromNote}
              onBack={backFromNote}
              onTogglePanels={narrow ? undefined : cyclePanels}
              fullScreen={!narrow && (layout === 1 || listAway)}
              initialFind={findOnOpen?.noteId === nav.noteId ? findOnOpen : undefined}
              onShowFolder={(view) => {
                // out of the search results: the folders show, this one chosen, the note in its list
                setSearch('')
                showView(view)
              }}
              onOpenTag={(tag) => {
                setSearching(null)
                setNav({ ...nav, view: { kind: 'tag', tag } })
                if (narrow) setPane('list')
                else if (layout === 1) setLayout(2)
              }}
            />
            )
          ) : noteDoc && nav.noteId ? (
            <NoteOpening key={nav.noteId} onBack={backFromNote} onShowNotes={!narrow && layout === 1 ? () => setLayout(wide ? 3 : 2) : undefined} />
          ) : (
            <div className="no-note">
              {narrow ? null : (
                <>
                  <p>Select a note or create a new one.</p>
                  {layout === 1 && (
                    <button className="text" onClick={() => setLayout(wide ? 3 : 2)}>
                      <PanelLeft size={16} /> Show notes
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </main>
        {/* a second note beside or under the open one (lib/noteTabs) */}
        {sideShown && Editor && <SplitResizer />}
        {sideShown && Editor && (
        <Editor.SideNote
          noteId={openTabs.side!}
          Editor={Editor.NoteEditor}
          onFollow={(id) => (id === nav.noteId ? undefined : setSide(id))}
          onOpenNote={openNote}
          onSwap={() => openNote(openTabs.side!)}
          onInTab={() => {
            const id = openTabs.side!
            setSide(null)
            openInTab(id)
          }}
          onClose={() => setSide(null)}
        />
        )}
        </div>
      </Panel>
      {narrow && searching && (
        <PhoneSearch
          ref={searchScreen}
          query={searching.query}
          onQuery={(query) => setSearching((s) => s && { ...s, query })}
          // (shown under the note while a finger pulls it away)
          covered={pane === 'note' && peek === null}
          activeNoteId={nav.noteId}
          onOpen={(id, findText) => {
            hideKeyboardIfTyping()
            openNote(id, findText ?? searching.query)
          }}
          onCancel={cancelSearch}
        />
      )}
      <PaneDropLayer />
      {!askLeft && askHost}
      <Suspense fallback={null}>
        {wsOn && (workspace !== 'never' || wsPeek) && (
          <Suspense fallback={
              // (pulled in before it's loaded)
              wsPeek || (narrow && workspace === 'open') ? (
                <div className="ws-overlay">
                  <div className="ws-top">
                    <span className="ws-title">Workspace</span>
                    <span className="ws-grow" />
                    <button className="icon" onClick={() => setWorkspace('closed')} aria-label="Close the workspace">
                      <X size={19} />
                    </button>
                  </div>
                </div>
              ) : null
            }
          >
            <Workspace
              hidden={workspace !== 'open' && !wsPeek}
              coming={wsPeek && workspace !== 'open'}
              docked={wsDocked}
              place={wsLay.place}
              side={wsLay.side}
              onDock={canDock ? setDocked : undefined}
              onClose={() => setWorkspace('closed')}
              // beside the notes: the note opens next to it; over them: the workspace steps aside, a pill brings it back
              onOpenNote={(id, find) => {
                if (!wsDocked) setWorkspace('hidden')
                openNote(id, find)
              }}
            />
          </Suspense>
        )}
        {/* (phones: the bar's Workspace tab) */}
        {!narrow && wsOn && (workspace === 'hidden' || workspace === 'closed') && !wsPillOff && (
          <div className={`ws-back-pill${backTo.length > 0 && nav.noteId && editorVisible ? ' above-link' : ''}`}>
            <button className="ws-back-go" onClick={() => setWorkspace('open')} title="Open the workspace again (Ctrl+`)">
              <TintIcon icon={FolderCode} color={WORKSPACE_COLOR} size={16} /> {workspace === 'hidden' ? 'Back to the workspace' : 'Workspace'}
            </button>
            <button className="icon" aria-label="Hide this button (the workspace is still in the folders list)" title="Hide" onClick={() => setWsPillOff(true)}>
              <X size={14} />
            </button>
          </div>
        )}
        {terminalOpen && (
          <Suspense fallback={null}>
            <TerminalView onClose={() => setTerminalOpen(false)} />
          </Suspense>
        )}
        {/* (before the settings, which open over it) */}
        {filmOf && <VideoScenes key={filmOf} folderId={filmOf} onOpenNote={openNote} />}
        {booksOpen && (
          <BooksPage
            onOpenNote={openNote}
            onImport={(tab, folderId) => setWebImport({ folderId, startOn: { tab } })}
            onSettings={(at) => (closeBooks(), setSettingsAt(at), setSettingsOpen('data'))}
          />
        )}
        {marksOpen && <MarksPage onOpenNote={openNote} />}
        {libraryOpen && synced && <LibraryPage onSettings={() => (closeLibrary(), setSettingsAt('File library'), setSettingsOpen('data'))} />}
        {settingsOpen && <SettingsDialog tab={settingsOpen === true ? undefined : settingsOpen} section={settingsAt} onClose={() => setSettingsOpen(false)} />}
        {readingOf.folderId && <ReadThrough key={readingOf.folderId} folderId={readingOf.folderId} at={readingOf.at} onOpenNote={openNote} />}
        {boardOf && synced && <ProjectView target={boardOf} onOpenNote={openNote} />}
        {fieldsOpen.table && <FieldsTable key={fieldsOpen.table} folderId={fieldsOpen.table} onOpenNote={openNote} />}
        {fieldsOpen.edit && <FieldsEditor key={fieldsOpen.edit} folderId={fieldsOpen.edit} />}
        {/* (after the pages it can be opened over: it lies on top, and its note over them) */}
        {study.open && <StudyAll key={`${study.folderId ?? ''}${study.words}`} folderId={study.folderId} words={study.words} onOpenNote={(id, find) => (closeReading(), closeBoard(), openNote(id, find))} />}
        {presented && <Present key={presented.id} onOpenNote={(id) => (closeReading(), openNote(id))} />}
        {counting && <WordGoal key={counting.id} of={counting} />}
        {packaging && <PackageDialog ask={packaging} />}
        {reviewed && <ReviewChanges key={reviewed} task={reviewed} />}
        {moving && <MoveDialog target={moving} onClose={() => setMoving(null)} />}
      </Suspense>
      {/* the way back from a link: centred on the whole screen, where "Back to chat" sits (above it when both show) */}
      {backTo.length > 0 &&
        nav.noteId &&
        editorVisible &&
        createPortal(
          <div className={`link-back${chatAside ? ' above-chat' : ''}`}>
            <button className="link-back-go" onClick={goBackTo} title="Back to where the link was">
              <ArrowLeft size={16} />
              <span className="link-back-to">{backTo.at(-1)!.noteId !== nav.noteId ? `Back to ${noteTitle(backTo.at(-1)!.noteId)}` : 'Back'}</span>
            </button>
            <button className="icon" aria-label="Forget the way back" onClick={() => setBackTo([])}>
              <X size={15} />
            </button>
          </div>,
          document.body,
        )}
      {narrow && (
        <PhoneNav
          active={phoneTab}
          where={`${pane}:${nav.view.kind}:${nav.noteId ?? ''}`}
          onTab={onPhoneTab}
          onCustomize={customizeBar}
        />
      )}
      <ColumnDrag enabled={!narrow} />
      <Toaster />
      <Suspense fallback={null}>
        <UpdateBanner />
      </Suspense>
      <DemoBanner onTour={() => setTourOpen(true)} />
      <HideKeyboardButton />
      <RecordingPill shownNoteId={editorVisible && !noteLockedBy ? nav.noteId : null} onOpen={(id) => openFromReminder.current(id)} />
      <Suspense fallback={null}>{picture && <ImageViewer key={picture.attachmentId} target={picture} onClose={closeImageViewer} />}</Suspense>
      <Suspense fallback={null}>{shownFile && <FileViewer key={shownFile.attachmentId} target={shownFile} onClose={closeFileViewer} />}</Suspense>

      <Suspense fallback={null}>{refsOf && <ReferencesDialog noteId={refsOf} onOpen={followLink} />}</Suspense>
      <Suspense fallback={null}>
        {tourOpen && <Tour onClose={() => setTourOpen(false)} onSettings={() => setSettingsOpen('sync')} onGuide={() => setGuideOpen(true)} />}
        {helpOpen && <ControlsHelp onClose={() => controlsHelp.set({ open: false })} />}
        {guideOpen && <ServerGuideDialog onClose={() => setGuideOpen(false)} onSettings={(tab) => setSettingsOpen(tab ?? true)} />}
        {webImport && <WebImportDialog key={webImport.url ?? ''} folderId={webImport.folderId} startOn={webImport.startOn} initialUrl={webImport.url} onClose={() => setWebImport(null)} onOpen={(id) => openNote(id)} />}
      </Suspense>
      {paletteOpen && (
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          onOpenNote={openNote}
          onOpenFolder={(folderId) => showView({ kind: 'folder', folderId })}
          onOpenTag={(tag) => showView({ kind: 'tag', tag })}
          onSearch={showSearch}
        />
      )}
    </div>
  )
}
