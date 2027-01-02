import { errorText, warmUpAi } from '../lib/jobs'
import { useWorkspace, noteDetails, workspaceDoc } from '../lib/workspace'
import { colorValue, shownEnds } from '../lib/folderLook'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor, useEditorState, type Editor as TiptapEditor } from '@tiptap/react'
import { createPortal } from 'react-dom'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { KindedTaskList as TaskList } from './checklistKind'
import { AiPillMenu, AiTaskItem } from './aiTask'
import { MadeFromNote } from './MadeFromNote'
import { goToItem, itemPos } from './AiPillMenu'
import { flashItem } from './itemFlash'
import { NO_FILE, arrivingAtItem, clearItemOpener, fileFor, fileShown, openItem, openPassage, openResultSource, passageFor, passageShown, returnItemJump, setItemOpener, takeItemJump, whereIsItem } from '../lib/itemJump'
import { showToast } from '../lib/toast'
import { TableKit } from '@tiptap/extension-table'
import { JobTag } from './jobTag'
import { ReplyTime } from './replyTime'
import { BlockIndent } from './indent'
import { Uncertain } from './uncertain'
import { ChecklistClipboard } from './checklistCopy'
import { ItemCopyButton } from './ItemCopyButton'
import { ItemButtonsRoom } from './itemButtonsRoom'
import { ItemAddRow } from './itemAddRow'
import { LineBetween, lineBeside } from './lineBetween'
import { TableTools } from './tableTools'
import { ColorMarks } from './colors'
import { BlockClipboard } from './blockClipboard'
import { CatchUpSelection, KeepPlace } from './keepPlace'
import type * as Y from 'yjs'
import { BOXES, getNotes, CONTENT_FIELD, getDrawingMeta, getTranscripts, newId, setCanvasData, setGrid, DEFAULT_GRID } from '@nodaro/core'
import { DrawingNode, NoteContext } from '../drawing/DrawingNode'
import { InkToolbar } from '../drawing/InkToolbar'
import { PencilPalette, PencilToolsButton } from '../drawing/PencilPalette'
import { inkUi, useInkUi } from '../drawing/toolState'
import { AudioNode, FileNode, ImageNode, insertFiles } from './nodes'
import { RememberPlace } from './lastPlace'
import { Model3dNode, insertModel3d } from './model3d'
import { PictureNode, insertPicture } from './picture'
import { saveWordHere } from './saveWord'
import { FlashcardsNode, cardsFromSelection, insertFlashcards, insertQuiz } from './flashcards'
import { TrackerNode, insertTracker } from './tracker'
import { VideoNode } from './video'
import { UndoContext } from './undo'
import { createUndoManager } from './undoManager'
import { EditorToolbar } from './EditorToolbar'
import { STYLES, applyStyle } from './editorStyles'
import { slashMenu } from './slashMenu'
import { registerCommands, type Command } from '../lib/commands'
import { compileNote, convertAllHandwriting, noteAction } from '../lib/ai'
import { saveAsTemplate } from '../lib/templates'
import { rememberScroll, scrollPlace } from '../lib/scrollMemory'
import { sliding } from '../lib/keyboardGlide'
import { placeReader, returnTo } from './holdPlace'
import { holdTodos } from '../lib/todoHold'
import { isSyncConfigured, settings } from '../lib/settings'
import { noteHasContent } from '../lib/workspace'
import { holdCaretScroll } from '../lib/keyboard'
import { useInputDebugLog } from './debugInput'
import { FindInNote } from './find'
import { FindBar } from './FindBar'
import { SectionFold, openSection } from './sectionFold'
import { jumpInUse, jumpKey, pageInUse, pageKey, setNoteInUse } from './noteJump'
import { Hashtags } from './hashtags'
import { TitleEmoji } from './titleEmoji'
import { Boxes, setBox } from './boxes'
import { addSlideLayout, addSpeakerNotes, endSlide } from './slides'
import { insertLesson } from './insertLesson'
import { FieldsPlace } from './fieldsPlace'
import { useFields } from '../lib/fields'
import { CodeBlocks, insertDrawn } from './codeBlocks'
import { CodeCopy } from './codeCopy'
import { MeetingSetup } from './MeetingSetup'
import { DailyAgenda } from './DailyAgenda'
import { useStore } from '../lib/store'
import { meetingSetup } from '../lib/meeting'
import { openPresent } from '../lib/present'
import { cardMaker, showsCardMaker } from '../lib/cardMaker'
import { MakeCards } from '../components/MakeCards'
import { notePart } from '../lib/askChat'
import { SuggestTitleBar, suggestAfterPaste, suggestTitle } from './SuggestTitle'
import { ListenButtons } from './listenButtons'
import { LinkOpener } from './linkOpener'
import { NoteAddresses } from './noteAddresses'
import { LinkPicker, LinkedFrom, NoteLink } from './noteLink'
import { linkNotesAt } from './noteDrop'
import { draggedNotes } from '../lib/noteDrag'
import { RelatedNotes } from '../components/RelatedNotes'
import { OrderNav } from '../components/OrderNav'
import { WordCount } from '../components/WordCount'
import { NotePath } from '../components/NotePath'
import type { View } from '../components/Sidebar'
import { DueDate } from './dueDate'
import { VersionHistory } from '../components/VersionHistory'
import { ShareDialog } from '../components/ShareDialog'
import { ShareWithDialog } from '../components/ShareWithDialog'
import { scanIntoNote, scannerAvailable } from '../lib/scanner'
import { localFolderLink, takeQuickAction } from '../lib/appLinks'

import { printNote } from '../lib/printNote'
import { later } from '../lib/later'
import { setNoteReadOnly, useNoteReadOnly } from '../lib/readOnly'
import { bookKey, openBooks, passageToShow, setOpenBook, type Passage } from '../lib/books'
import { attachmentBlob, attachmentUrl } from '../lib/attachments'
import { isBookFile } from '../lib/bookFile'
import { featuresOff } from '../lib/features'
import { openFile } from '../lib/files'
import { useRootClass } from '../lib/rootClass'
import { pageOf, viewKind } from '../lib/fileViewer'

// (its own boundary below: the editor itself must never wait for it, see loadEditor in App.tsx)
const NoteFields = lazy(() => import('../components/NoteFields'))
const BookReader = lazy(() => import('../reader/BookReader').then((m) => ({ default: m.BookReader })))

const NoteContents = later(() => import('./NoteContents').then((m) => m.NoteContents))

interface Props {
  noteId: string
  doc: Y.Doc
  folderId: string | null
  onOpenNote: (id: string, find?: string) => void
  /** a tapped link to another note (kept in the back/forward trail) */
  onFollowLink?: (id: string, find?: string) => void
  onBack?: () => void
  /** iPad/desktop: cycle folders / notes / full-screen note */
  onTogglePanels?: () => void
  fullScreen?: boolean
  /** show the notes with this #tag */
  onOpenTag?: (tag: string) => void
  /** show the find bar with this text (a note opened from search results; `n` changes on every open) */
  initialFind?: { query: string; n: number }
  /** show the folder the note is in (its path at the top) */
  onShowFolder?: (view: View) => void
  /** the note beside the open one (lib/noteTabs): ⌘F only while you're in it, its commands not in ⌘K */
  secondary?: boolean
  /** a row under the toolbar, above the path (the tabs); with `secondary`, laid over the note's top (its own bar) */
  header?: React.ReactNode
}

export function NoteEditor({ noteId, doc, folderId, onOpenNote, onFollowLink = onOpenNote, onBack, onTogglePanels, fullScreen, initialFind, onOpenTag, onShowFolder, secondary, header }: Props) {
  const undoManager = useMemo(() => createUndoManager(doc), [doc])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [contentsOpen, setContentsOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareWithOpen, setShareWithOpen] = useState(false)
  const onFollowLinkRef = useRef(onFollowLink)
  onFollowLinkRef.current = onFollowLink
  const onOpenNoteRef = useRef(onOpenNote)
  onOpenNoteRef.current = onOpenNote
  /** the [[ link picker: where it is, and what it replaces */
  const [picker, setPicker] = useState<{ x: number; y: number; top: number; range: { from: number; to: number } | null } | null>(null)
  const editorForPicker = useRef<TiptapEditor | null>(null)
  const openLinkPicker = (range: { from: number; to: number } | null) => {
    const ed = editorForPicker.current
    if (!ed) return
    const pos = range ? range.from : ed.state.selection.from
    const c = ed.view.coordsAtPos(pos)
    setPicker({ x: c.left, y: c.bottom, top: c.top, range })
  }
  /** a tapped #tag: offer to show the notes with it */
  const [tagChip, setTagChip] = useState<{ tag: string; x: number; y: number } | null>(null)
  useEffect(() => {
    if (!tagChip) return
    const hide = () => setTagChip(null)
    const t = setTimeout(hide, 5000)
    window.addEventListener('keydown', hide)
    return () => {
      clearTimeout(t)
      window.removeEventListener('keydown', hide)
    }
  }, [tagChip])
  useEffect(() => () => undoManager.destroy(), [undoManager])
  const ctx = useMemo(() => ({ doc, noteId }), [doc, noteId])
  // read only (the note, or a folder it's in): nothing in it changes by accident
  const ro = useNoteReadOnly(noteId)
  const ws = useWorkspace()
  const titleLook = useMemo(() => {
    const color = ws.openNotes.find((n) => n.id === noteId)?.color
    const plain = colorValue(color)
    if (plain) return { cls: ' has-title-color', style: { '--note-title-color': plain } as React.CSSProperties }
    const ends = shownEnds(color)
    return ends && { cls: ' has-title-grad', style: { '--grad-a': ends[0], '--grad-b': ends[1] } as React.CSSProperties }
  }, [ws.notes, noteId])
  const readOnly = ro.readOnly
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly

  // its folder's fields, under its title
  const hasFields = useFields(folderId).length > 0
  const [fieldsPlace] = useState(() => {
    const el = document.createElement('div')
    el.contentEditable = 'false'
    return el
  })

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          undoRedo: false, // the shared Yjs undo manager handles history
          // listen:<recording>@<seconds> – a meeting note's ▶ link into its recording
          link: { openOnClick: false, autolink: true, isAllowedUri: (url, ctx) => url.startsWith('nodaro:') ? localFolderLink.test(url) : /^listen:[a-z0-9]+@\d+$/i.test(url) || ctx.defaultValidate(url) },
        }),
        Collaboration.configure({ document: doc, field: CONTENT_FIELD, yUndoOptions: { undoManager } }),
        KeepPlace,
        CatchUpSelection,
        SectionFold.configure({ noteId }),
        LinkOpener.configure({ noteId }),
        ColorMarks,
        CodeCopy,
        CodeBlocks,
        Boxes,
        FieldsPlace.configure({ place: fieldsPlace }),
        ListenButtons,
        TaskList,
        AiTaskItem.configure({ nested: true }),
        ItemButtonsRoom,
        RememberPlace,
        ItemAddRow,
        LineBetween,
        BlockIndent,
        JobTag,
        ReplyTime.configure({ noteId }),
        Uncertain,
        ChecklistClipboard.configure({ doc }),
        BlockClipboard.configure({ doc }),
        TableTools,
        TableKit.configure({ table: { resizable: true, lastColumnResizable: false, cellMinWidth: 60 } }),
        DrawingNode,
        ImageNode,
        DueDate,
        NoteLink.configure({
          onOpen: (id, find, item, resultSource, passage) => {
            if (passage) return openPassage(id, passage, noteId)
            if (item) return void openItem(id, item, { from: noteId })
            if (resultSource) return void openResultSource(noteId, id, (to) => onFollowLinkRef.current(to))
            onFollowLinkRef.current(id, find)
          },
          onTrigger: (range) => openLinkPicker(range),
        }),
        NoteAddresses,
        TitleEmoji,
        Hashtags.configure({ onTagClick: (tag, rect) => setTagChip({ tag, x: rect.left, y: rect.bottom }) }),
        FindInNote.configure({
          // drawings, pictures and recordings are found by their recognised text
          transcriptOf: (node) => {
            const t = getTranscripts(doc)
            if (node.type.name === 'drawing') return t.get(node.attrs.drawingId) ?? null
            // a picture: its own text, and any handwriting drawn on it
            const parts = [node.attrs.attachmentId && t.get(`att:${node.attrs.attachmentId}`), node.attrs.drawingId && t.get(node.attrs.drawingId)]
            return parts.filter(Boolean).join('\n') || null
          },
        }),
        AudioNode,
        FileNode,
        Model3dNode,
        PictureNode,
        FlashcardsNode,
        TrackerNode,
        VideoNode,
      ],
      // (made afresh when it turns read only or back, so its pictures, drawings and checkboxes follow)
      editable: !readOnly,
      editorProps: {
        // the second note's bar lies over its top (--crumb-bar-h): the cursor isn't left under it
        ...(secondary ? { scrollThreshold: { top: 38, right: 0, bottom: 0, left: 0 }, scrollMargin: { top: 43, right: 5, bottom: 5, left: 5 } } : {}),
        attributes: { class: `note-content${readOnly ? ' read-only' : ''}`, spellcheck: 'true', 'data-note-id': noteId },
        handlePaste: (view, event) => {
          if (readOnlyRef.current) return true
          const files = Array.from(event.clipboardData?.files ?? [])
          // a lot pasted into an empty note: a title and tags are suggested
          if (!files.length) suggestAfterPaste(noteId, event.clipboardData?.getData('text/plain') ?? '', view.state.doc.textContent.trim().length < 3)
          if (!files.length) return false
          // copied from Nodaro (a checklist item with its pictures…): the blocks, not just the picture
          if (event.clipboardData?.getData('text/html').includes('data-nodaro-blocks')) return false
          event.preventDefault()
          void insertFiles(editorRef.current!, files, 'cursor')
          return true
        },
        handleDrop: (view, event, _slice, moved) => {
          if (readOnlyRef.current) return true
          // notes dragged from the side panel: links, right where they're dropped
          const dragged = moved ? [] : draggedNotes(event.dataTransfer)
          if (dragged.length) {
            event.preventDefault()
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
            const notes = dragged.filter((id) => id !== noteId).flatMap((id) => noteDetails(id) ?? [])
            const tr = at == null ? null : linkNotesAt(view.state, at, notes)
            if (tr) {
              view.dispatch(tr)
              view.focus()
            }
            return true
          }
          const files = Array.from(event.dataTransfer?.files ?? [])
          if (moved || !files.length) return false
          event.preventDefault()
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
          void insertFiles(editorRef.current!, files, pos)
          return true
        },
      },
    },
    [doc, readOnly],
  )
  // the to-dos you're in aren't moved by the server's sorting
  useEffect(() => (editor && !readOnly ? holdTodos(editor, doc) : undefined), [editor, doc, readOnly])
  // a selection (whole blocks, roughly): an Edit in the note's chat changes just that part
  useEffect(() => {
    if (!editor) return
    let t: ReturnType<typeof setTimeout> | undefined
    const update = () => {
      clearTimeout(t)
      t = setTimeout(() => {
        const { from, to, empty, $from, $to } = editor.state.selection
        const text = empty ? '' : editor.state.doc.textBetween(from, to, '\n', ' ').trim()
        if (!text) {
          if (notePart.get().part?.noteId === noteId) notePart.set({ part: null })
          return
        }
        // a selection ending right at the start of a block doesn't take that block in
        const last = $to.parentOffset === 0 && $to.index(0) > $from.index(0) ? $to.index(0) : $to.index(0) + 1
        notePart.set({ part: { noteId, from: $from.index(0), to: last, text: text.slice(0, 2000) } })
      }, 150)
    }
    editor.on('selectionUpdate', update)
    return () => {
      clearTimeout(t)
      editor.off('selectionUpdate', update)
      if (notePart.get().part?.noteId === noteId) notePart.set({ part: null })
    }
  }, [editor, noteId])
  /**
   * Links to one to-do (lib/itemJump.ts): it finds the note the to-do is in now, and this note shows it.
   * Opened by such a link: once the to-do is drawn, it's scrolled to and flashed. Not here after all (what
   * this device knew was behind): looked up once more, and the note it's in opens.
   */
  useEffect(() => {
    if (!editor) return
    const show = (aiId: string) => {
      setOpenBook(noteId, null) // (a book over the note would hide it)
      void goToItem(editor, aiId, false)
    }
    let alive = true
    /** the PDF in this note, at a page a link points to; false when there's no PDF here (yet) */
    const pdfAt = async (to: Passage, page: number) => {
      const pdfs: { attachmentId: string; name: string; mime: string }[] = []
      editor.state.doc.descendants((n) => {
        if (n.type.name === 'file' && viewKind(n.attrs.name, n.attrs.mime) === 'pdf') pdfs.push(n.attrs as (typeof pdfs)[number])
      })
      if (!pdfs.length) return false
      // (now, not once it's here: you may have left by then, and it shouldn't open when you come back)
      passageShown(to)
      const slow = window.setTimeout(() => alive && showToast('Getting the PDF…'), 700)
      let missing = false
      try {
        for (const f of pdfs) {
          await attachmentUrl(f.attachmentId).catch(() => null)
          const file = await attachmentBlob(f.attachmentId).catch(() => null)
          if (!alive) return true
          if (!file) missing = true
          // (told by what's in it: its id changes when the note is encrypted)
          else if ((await bookKey(file)) === to.book) {
            const cardsIn = editor.isEditable && !featuresOff.get().off.includes('flashcards') ? noteId : undefined
            if (alive) await openFile(f.attachmentId, f.name, f.mime, { noteId, cardsIn, page, here: true })
            return true
          }
        }
        showToast(missing ? 'That PDF hasn’t been downloaded to this device yet – try again when online.' : NO_FILE)
      } catch (e) {
        showToast((e as Error).message)
      } finally {
        clearTimeout(slow)
      }
      return true
    }
    /** the book in this note, at a passage a link points to; false when there's no book here (yet) */
    const readAt = async (to: Passage) => {
      const page = pageOf(to.cfi)
      if (page) return pdfAt(to, page)
      const here = booksIn(editor)
      if (!here.length) return false
      let id = here[0].id
      // (more than one: told apart by what's in the file)
      if (here.length > 1)
        for (const b of here) {
          await attachmentUrl(b.id).catch(() => null)
          const file = await attachmentBlob(b.id).catch(() => null)
          if (file && (await bookKey(file)) === to.book) {
            id = b.id
            break
          }
        }
      if (editor.isDestroyed) return false
      passageToShow.set({ at: { ...to, noteId } })
      setOpenBook(noteId, id)
      return true
    }
    const noBook = (to: Passage) => showToast(pageOf(to.cfi) ? NO_FILE : 'That book isn’t in this note any more')
    const read = (to: Passage) => void readAt(to).then((ok) => ok || noBook(to))
    /** blocks from the book beside (or over) this note, at its end */
    const add = (blocks: object[], scroll: boolean) => {
      if (readOnlyRef.current || !editor.isEditable) return false
      const { doc: d } = editor.state
      const end = d.lastChild
      // before an empty last line, which stays there to write on
      const blank = end?.type.name === 'paragraph' && !end.content.size
      const at = d.content.size - (blank ? end.nodeSize : 0)
      if (!editor.commands.insertContentAt(at, blank ? blocks : [...blocks, { type: 'paragraph' }], { updateSelection: false })) return false
      if (scroll)
        requestAnimationFrame(() => {
          if (!editor.isDestroyed) openSection(editor.view, at)
          const dom = editor.isDestroyed ? null : editor.view.nodeDOM(at)
          if (!(dom instanceof HTMLElement)) return
          holdCaretScroll()
          dom.scrollIntoView({ block: 'center', behavior: 'smooth' })
        })
      return true
    }
    const showFile = (file: string, exact = false) => {
      const books = booksIn(editor)
      let at = -1
      editor.state.doc.descendants((n, pos) => {
        // (sealed meanwhile, it has another id: a note's only book is still that one)
        if (at < 0 && n.type.name === 'file' && (n.attrs.attachmentId === file || (!exact && books.length === 1 && n.attrs.attachmentId === books[0].id))) at = pos
        return at < 0
      })
      if (at >= 0) openSection(editor.view, at)
      const dom = at < 0 ? null : editor.view.nodeDOM(at)
      if (!(dom instanceof HTMLElement)) return false
      setOpenBook(noteId, null)
      holdCaretScroll()
      flashItem(editor.view, at)
      dom.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return true
    }
    const opener = { noteId, has: (aiId: string) => itemPos(editor, aiId) >= 0, show, open: (id: string, find?: string) => onFollowLinkRef.current(id, find), read, add, showFile }
    setItemOpener(opener)
    const jump = takeItemJump(noteId)
    let timer = 0
    // shown, and left alone long enough to have scrolled there
    let settled = !jump
    if (jump) {
      let tries = 0
      let asked = false
      const look = () => {
        if (!alive) return
        if (itemPos(editor, jump.aiId) >= 0) {
          show(jump.aiId)
          timer = window.setTimeout(() => (settled = true), 800)
          return
        }
        // the note may still be coming from the server (a second device): look again for a few seconds
        if (!asked && !jump.moved) {
          asked = true
          void whereIsItem(jump.aiId, noteId).then((now) => {
            if (!alive || !now.sure || !now.noteId || now.noteId === noteId) return
            settled = true
            void openItem(now.noteId, jump.aiId, { from: noteId, moved: true })
          })
        }
        if (tries++ < 25) timer = window.setTimeout(look, 200)
        else {
          settled = true
          showToast('That to-do isn’t in this note any more')
        }
      }
      timer = window.setTimeout(look, 50)
    }
    // opened by a link to a passage in its book (the note may still be coming from the server)
    let passageTimer = 0
    const lookForBook = async (tries: number) => {
      const to = passageFor(noteId)
      if (!alive || !to) return
      const ok = await readAt(to)
      if (!alive) return
      if (ok || tries >= 25) {
        passageShown(to)
        if (!ok) noBook(to)
      } else passageTimer = window.setTimeout(() => void lookForBook(tries + 1), 200)
    }
    // (not at once: a note's editor can be made first with the note before it)
    passageTimer = window.setTimeout(() => void lookForBook(0), 50)
    // opened at a book in it, from the Books page (the same: it may still be coming)
    let fileTimer = 0
    const lookForFile = (tries: number) => {
      const to = fileFor(noteId)
      if (!alive || !to) return
      const shown = showFile(to.file, to.exact)
      if (!shown && tries >= 25) showToast(NO_FILE)
      if (shown || tries >= 25) fileShown(noteId)
      else fileTimer = window.setTimeout(() => lookForFile(tries + 1), 200)
    }
    fileTimer = window.setTimeout(() => lookForFile(0), 50)
    return () => {
      alive = false
      clearTimeout(timer)
      clearTimeout(passageTimer)
      clearTimeout(fileTimer)
      clearItemOpener(opener)
      if (jump && !settled) returnItemJump(jump)
    }
  }, [editor, noteId])
  const editorRef = useRef<TiptapEditor | null>(null)
  editorRef.current = editor
  // a book in this note, open in the reader over it
  const openBook = useStore(openBooks, (s) => s.open[noteId] ?? null)
  const books = useEditorState({ editor, selector: (s) => (openBook && s.editor ? JSON.stringify(booksIn(s.editor)) : '[]') })
  const inNote = JSON.parse(books ?? '[]') as { id: string; name: string }[]
  // (its file gets a new id when the note is encrypted: a note's only book is still that one)
  const reading = openBook ? (inNote.find((b) => b.id === openBook) ?? (inNote.length === 1 ? inNote[0] : null)) : null
  const isReading = Boolean(reading)
  useRootClass('reading-book', isReading)
  const readingRef = useRef(isReading)
  readingRef.current = isReading
  editorForPicker.current = editor
  useInputDebugLog(editor)

  // Find in note: ⌘F / Ctrl+F, the ⋯ menu, or opened from search results
  const [find, setFind] = useState<{ text: string; n: number; focus: boolean } | null>(null)
  useEffect(() => {
    // from search results: show the matches, but don't pop up the keyboard
    if (initialFind?.query.trim()) setFind((f) => ({ text: initialFind.query, n: (f?.n ?? 0) + 1, focus: false }))
  }, [initialFind?.n, initialFind?.query])
  const openFind = () => {
    const sel = editor && !editor.state.selection.empty ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, ' ').slice(0, 100) : ''
    // a new key so the bar refocuses (and takes the selection) even if it's open
    setFind((f) => ({ text: sel || f?.text || '', n: (f?.n ?? 0) + 1, focus: true }))
  }
  const openFindRef = useRef(openFind)
  openFindRef.current = openFind
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const secondaryRef = useRef(secondary)
  secondaryRef.current = secondary
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f') {
        // two notes side by side: the one you're in finds (the open one, when you're in neither)
        const inSide = Boolean((document.activeElement as HTMLElement | null)?.closest?.('.side-note'))
        if (readingRef.current) return // (the book's own search)
        if (secondaryRef.current ? !rootRef.current?.contains(document.activeElement) : inSide) return
        e.preventDefault()
        openFindRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ⌘↓ / ⌘↑ when you're not typing: the bottom and top of the note (side by side: the one last used).
  // Page Up / Page Down: a screen at a time.
  // The open note listens for both.
  useEffect(() => {
    if (secondary) return
    const onKey = (e: KeyboardEvent) => {
      const way = pageKey(e)
      if (way) return void (pageInUse(scrollRef.current, way, e.repeat) && e.preventDefault())
      const end = jumpKey(e)
      if (!end) return
      e.preventDefault()
      jumpInUse(scrollRef.current, end)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [secondary])

  // ⌘K: what can be done to this note
  const encrypted = Boolean(ws.openNotes.find((n) => n.id === noteId)?.sealedMeta)
  const folderRef = useRef(folderId)
  folderRef.current = folderId
  useEffect(() => {
    // (under a book: nothing changes in the note unseen)
    if (!editor || (secondary && readOnly) || isReading) return
    const c = () => editor.chain().focus()
    const S = 'This note'
    const toggleRo = {
      id: 'read-only',
      label: readOnly ? 'Make this note editable' : 'Make this note read only',
      section: S,
      keywords: 'lock protect edit readonly view',
      run: () => setNoteReadOnly(noteId, ro, !readOnly),
    }
    const jumps = [
      { id: 'present', label: 'Present this note as slides', section: S, keywords: 'presentation slideshow powerpoint keynote lecture full screen talk', run: () => openPresent('note', noteId) },
      { id: 'contents', label: 'Contents of this note', section: S, keywords: 'outline headings table of contents toc sections chapters jump go to', run: () => setContentsOpen(true) },
      { id: 'to-bottom', label: 'Go to the bottom of the note', section: S, shortcut: '⌘↓', keywords: 'end last scroll down jump', run: () => jumpInUse(scrollRef.current, 'bottom') },
      { id: 'to-top', label: 'Go to the top of the note', section: S, shortcut: '⌘↑', keywords: 'start beginning first scroll up jump', run: () => jumpInUse(scrollRef.current, 'top') },
    ]
    // read only: only what leaves the note as it is
    if (readOnly)
      return registerCommands('editor', [
        toggleRo,
        { id: 'find', label: 'Find in note', section: S, shortcut: '⌘F', keywords: 'search', run: () => openFindRef.current() },
        ...jumps,
        { id: 'history', label: 'Version history', section: S, keywords: 'restore earlier undo', run: () => setHistoryOpen(true) },
        { id: 'share', label: 'Share a read-only link', section: S, keywords: 'public url send', run: () => setShareOpen(true) },
        { id: 'print', label: 'Print or save as PDF', section: S, keywords: 'share pdf export', run: () => void printNote(editor, doc, noteId) },
        { id: 'compile', label: 'Compile into a clean document with AI', section: S, keywords: 'ai tidy', run: () => void compileNote(editor, noteId).then((id) => onOpenNoteRef.current(id)).catch((e) => errorText(e) && alert(errorText(e))) },
        { id: 'template', label: 'Save as template', section: S, run: () => void saveAsTemplate(noteId).catch((e: Error) => showToast(e.message)) },
      ])
    const commands: Command[] = [
      toggleRo,
      { id: 'find', label: 'Find in note', section: S, shortcut: '⌘F', keywords: 'search replace', run: () => openFindRef.current() },
      ...jumps,
      { id: 'drawing', label: 'Add drawing', section: S, keywords: 'pen handwriting sketch ink', run: () => c().insertDrawing().run() },
      { id: 'canvas', label: 'Add canvas', section: S, keywords: 'draw art artwork paint layers zoom design svg sketch full screen', run: () => insertCanvas(editor, doc) },
      { id: 'sprite', label: 'Add sprite', section: S, keywords: 'pixel art game 2d tile icon grid draw animation', run: () => insertCanvas(editor, doc, true) },
      ...(scannerAvailable() ? [{ id: 'scan', label: 'Scan a document', section: S, keywords: 'camera paper pages', run: () => void scanIntoNote(editor, noteId) }] : []),
      { id: 'table', label: 'Insert table', section: S, keywords: 'grid rows columns', run: () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
      { id: 'formula', label: 'Add formula', section: S, keywords: 'math maths equation latex katex fraction', run: () => insertDrawn(editor, 'math') },
      { id: 'diagram', label: 'Add diagram', section: S, keywords: 'mermaid flowchart flow chart sequence mind map mindmap timeline gantt graph boxes arrows', run: () => insertDrawn(editor, 'mermaid') },
      { id: 'model3d', feature: 'model3d' as const, label: 'Add 3D model', section: S, keywords: '3d print stl cad sculta object design', run: () => insertModel3d(editor) },
      // (the server can't read an encrypted note, or put a picture in it)
      ...(encrypted ? [] : [{ id: 'make-picture', feature: 'pictures' as const, label: 'Make a picture with AI', section: S, keywords: 'image generate draw illustration gemini nano banana openai', run: () => insertPicture(editor) }]),
      { id: 'flashcards', feature: 'flashcards' as const, label: 'Add flash cards', section: S, keywords: 'deck study quiz anki quizlet learn memorize revise', run: () => insertFlashcards(editor) },
      { id: 'quiz', feature: 'flashcards' as const, label: 'Add a quiz', section: S, keywords: 'test exam questions multiple choice graded study learn teacher', run: () => insertQuiz(editor) },
      { id: 'lesson', label: 'Add lesson or game', section: S, keywords: 'interactive html web page play periodic table brain learn', run: () => insertLesson(editor) },
      { id: 'cards-from-text', feature: 'flashcards' as const, label: 'Make flash cards or a quiz from the selected text', section: S, keywords: 'deck study anki cloze learn ai highlight selection', run: () => (editor.state.selection.empty ? showToast('Select some text in the note first') : cardsFromSelection(editor, noteId)) },
      { id: 'save-word', feature: 'flashcards' as const, label: 'Save word', section: S, keywords: 'vocabulary vocab dictionary meaning definition remember learn', run: () => saveWordHere(editor, noteId, doc) },
      { id: 'tracker', feature: 'trackers' as const, label: 'Add tracker', section: S, keywords: 'track log workout gym sets reps weight exercise habit sleep reading progress graph chart stats', run: () => insertTracker(editor) },
      { id: 'line-above', label: 'Add a line above', section: S, keywords: 'insert before between blocks space cursor empty paragraph', run: () => lineBeside(editor, 'above') },
      { id: 'line-below', label: 'Add a line below', section: S, keywords: 'insert after between blocks space cursor empty paragraph', run: () => lineBeside(editor, 'below') },
      { id: 'checklist', label: 'Checklist', section: S, keywords: 'todo task list', run: () => c().toggleTaskList().run() },
      { id: 'link', label: 'Link to a note or to-do', section: S, keywords: '[[ reference another', run: () => openLinkPicker(null) },
      ...BOXES.map((b) => ({ id: `box-${b.kind}`, label: `Add ${b.label.toLowerCase()} box`, section: S, keywords: `coloured colored callout admonition ${b.kind === 'warning' ? 'caution danger' : b.kind === 'tip' ? 'hint' : b.kind === 'note' ? 'info' : ''}`, run: () => setBox(editor, b.kind) })),
      { id: 'slide-end', label: 'End the slide here', section: S, keywords: 'slides divider line new slide break split presentation present powerpoint', run: () => endSlide(editor) },
      { id: 'slide-layout', label: 'Slide layout', section: S, keywords: 'slides two columns picture beside text big words presentation present', run: () => addSlideLayout(editor) },
      { id: 'slide-notes', label: 'Add speaker notes', section: S, keywords: 'slides presenter say presentation present talk lecture', run: () => addSpeakerNotes(editor) },
      // (not "Coloured box": the four are above)
      ...STYLES.filter((st) => st.key !== 'box').map((st) => ({ id: `style-${st.key}`, label: `Style: ${st.label.replace(/^[^A-Za-z0-9]+/, '')}`, section: S, run: () => applyStyle(editor, st.key) })),
      { id: 'history', label: 'Version history', section: S, keywords: 'restore earlier undo', run: () => setHistoryOpen(true) },
      { id: 'share', label: 'Share a read-only link', section: S, keywords: 'public url send', run: () => setShareOpen(true) },
      { id: 'print', label: 'Print or save as PDF', section: S, keywords: 'share pdf export', run: () => void printNote(editor, doc, noteId) },
      { id: 'convert', label: 'Convert all handwriting to text', section: S, keywords: 'ocr recognise', run: () => void convertAllHandwriting(editor, noteId, doc) },
      { id: 'summary', label: 'Summarise with AI', section: S, keywords: 'summary ai', run: () => void noteAction(editor, noteId, 'summary').catch((e) => errorText(e) && alert(errorText(e))) },
      { id: 'todos', label: 'Extract to-dos with AI', section: S, keywords: 'tasks ai', run: () => void noteAction(editor, noteId, 'todos').catch((e) => errorText(e) && alert(errorText(e))) },
      { id: 'suggest-title', label: 'Suggest a title and tags with AI', section: S, keywords: 'name tag ai', run: () => void suggestTitle(noteId).catch((e) => errorText(e) && alert(errorText(e))) },
      { id: 'compile', label: 'Compile into a clean document with AI', section: S, keywords: 'ai tidy', run: () => void compileNote(editor, noteId).then((id) => onOpenNoteRef.current(id)).catch((e) => errorText(e) && alert(errorText(e))) },
      { id: 'template', label: 'Save as template', section: S, run: () => void saveAsTemplate(noteId).catch((e: Error) => showToast(e.message)) },
    ]
    const unregister = secondary ? undefined : registerCommands('editor', commands)
    const closeMenu = slashMenu(editor, commands, noteId, doc)
    return () => {
      closeMenu()
      unregister?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, noteId, doc, readOnly, ro.folderId, secondary, encrypted, isReading])

  // opened by "Scan" in the widget / Siri: scan straight away
  useEffect(() => {
    if (!editor) return
    const t = setTimeout(() => {
      if (!readOnlyRef.current && takeQuickAction(noteId, 'scan') && scannerAvailable()) void scanIntoNote(editor, noteId)
    }, 400)
    return () => clearTimeout(t)
  }, [editor, noteId])

  // Leave drawing mode when switching notes.
  useEffect(() => () => inkUi.set({ activeDrawing: null, palette: null }), [noteId])
  // a note with handwriting or pictures: have the server load its handwriting model now
  useEffect(() => {
    if (!editor || !isSyncConfigured()) return
    let found = false
    editor.state.doc.descendants((n) => {
      if (n.type.name === 'drawing' || n.type.name === 'image') found = true
      return !found
    })
    if (found) warmUpAi()
  }, [editor, noteId])

  /**
   * Back where you were in this note last time (switching notes doesn't lose your place) – unless
   * it was opened at something to find (a search result, a passage). It's kept there while a long note
   * draws and its pictures load; a scroll or tap of your own meanwhile wins.
   */
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !editor) return
    const to = initialFind?.query.trim() || arrivingAtItem(noteId) ? null : scrollPlace(noteId)
    const read = placeReader(editor.view, el)
    let restoring = to !== null
    let pending = 0
    const remember = () => {
      // (sliding up with the keyboard: where it is once it's there)
      if (sliding()) return void (pending = requestAnimationFrame(remember))
      pending = 0
      const place = read()
      if (place !== undefined) rememberScroll(noteId, place)
    }
    const onScroll = () => {
      if (!restoring && !pending) pending = requestAnimationFrame(remember)
    }
    // (it stops when something else scrolls, too: that's the place now)
    const done = () => {
      restoring = false
      onScroll()
    }
    const stop = to ? returnTo(editor.view, el, to, done, () => arrivingAtItem(noteId)) : null
    el.addEventListener('scroll', onScroll, { passive: true })
    // (typing in the line it's remembered by, or adding lines above: nothing scrolls, but it's another line now)
    let typed: ReturnType<typeof setTimeout> | undefined
    const onUpdate = () => {
      clearTimeout(typed)
      typed = setTimeout(onScroll, 200)
    }
    editor.on('update', onUpdate)
    return () => {
      stop?.()
      clearTimeout(typed)
      editor.off('update', onUpdate)
      // (each scroll is remembered as it happens: by now the note may be off the page, at 0)
      cancelAnimationFrame(pending)
      el.removeEventListener('scroll', onScroll)
    }
    // (the note's page is there once the editor is)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, editor])

  // New, empty note: put the cursor in it. (Not one whose text just hasn't arrived from another
  // device yet: the cursor would sit at the very start, and the keyboard would open on a phone.)
  useEffect(() => {
    if (editor && editor.isEmpty && editor.isEditable && !noteHasContent(noteId)) editor.commands.focus('start')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  /**
   * "Pencil draws anywhere": when the Apple Pencil touches typed text, start a
   * drawing right there instead of moving the cursor (unless the user prefers
   * iPadOS Scribble, which turns handwriting into typed text).
   */
  const onPointerDownCapture = (e: React.PointerEvent) => {
    // a menu opened from the note is drawn elsewhere on the page, but its touches come through here too
    if (!e.currentTarget.contains(e.target as Node)) return
    // Touching the text (not a drawing) ends drawing mode, which also lets
    // iPadOS Scribble work there again.
    // Closed only once the tap is over: closing hides the drawing's footer, and
    // if the page moved under the finger now, a tap on a button below would miss.
    if (inkUi.get().activeDrawing && (e.target as HTMLElement).closest('.ProseMirror') && !(e.target as HTMLElement).closest('.drawing-block, .image-block.marking-up')) {
      const close = () => {
        window.removeEventListener('pointerup', close, true)
        window.removeEventListener('pointercancel', close, true)
        setTimeout(() => inkUi.set({ activeDrawing: null, palette: null }), 0)
      }
      window.addEventListener('pointerup', close, true)
      window.addEventListener('pointercancel', close, true)
    }
    if (e.pointerType !== 'pen' || !editor || readOnly) return
    if (!inkUi.get().pencilSeen) inkUi.set({ pencilSeen: true })
    const target = e.target as HTMLElement
    // Only start a drawing when the Pencil touches text – never when it taps a
    // control, a picture or an existing drawing.
    if (
      target.closest('.note-fields, .drawing-block, .image-block, .audio-block, .file-block, button, a, input, select, textarea, label') ||
      settings.get().pencilInText !== 'draw'
    )
      return
    e.preventDefault()
    e.stopPropagation()
    const hit = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
    let pos = editor.state.doc.content.size
    if (hit) {
      const $pos = editor.state.doc.resolve(hit.pos)
      pos = $pos.depth > 0 ? $pos.after(1) : hit.pos
    }
    editor.chain().insertContentAt(pos, { type: 'drawing', attrs: { drawingId: newId() } }).run()
    const node = editor.state.doc.nodeAt(pos)
    if (node?.type.name === 'drawing') inkUi.set({ activeDrawing: node.attrs.drawingId })
  }

  // flash cards being made from this note's text, or a book or file in it
  const making = useStore(cardMaker, (s) => (s.making?.noteId === noteId ? s.making : null))
  useEffect(() => showsCardMaker(noteId), [noteId])

  const isEmpty = useEditorState({ editor, selector: (s) => s.editor?.isEmpty ?? true })
  // a new meeting: its setup first (who's there, the agenda), then it records
  const settingUp = useStore(meetingSetup, (m) => m.noteId === noteId)

  // two notes side by side: the drawing tools show in the one being drawn in
  const activeDrawing = useInkUi((s) => s.activeDrawing)
  const drawingHere = activeDrawing !== null && Boolean(editor && hasDrawing(editor, activeDrawing))
  const inkHere = secondary ? drawingHere : activeDrawing === null || drawingHere
  // opened at something to find in the note: the note shows
  useEffect(() => {
    if (initialFind?.query.trim() || arrivingAtItem(noteId)) setOpenBook(noteId, null)
  }, [initialFind?.n, initialFind?.query, noteId])
  if (!editor) return null
  return (
    <NoteContext.Provider value={ctx}>
      <UndoContext.Provider value={undoManager}>
        <div className={`editor${titleLook?.cls ?? ''}${reading ? ' reading' : ''}`} style={titleLook?.style} ref={rootRef} onPointerDownCapture={() => setNoteInUse(scrollRef.current)} onFocusCapture={() => setNoteInUse(scrollRef.current)}>
          <EditorToolbar
            editor={editor}
            noteId={noteId}
            folderId={folderId}
            onOpenNote={onOpenNote}
            onBack={onBack}
            onTogglePanels={onTogglePanels}
            fullScreen={fullScreen}
            onFind={openFind}
            onLinkNote={() => openLinkPicker(null)}
            onContents={() => setContentsOpen(true)}
            onHistory={() => setHistoryOpen(true)}
            onShareLink={isSyncConfigured() ? () => setShareOpen(true) : undefined}
            onShareWith={isSyncConfigured() ? () => setShareWithOpen(true) : undefined}
            onPrint={() => printNote(editor, doc, noteId)}
            readOnly={ro}
            scroller={scrollRef}
          />
          {!secondary && header}
          {find && <FindBar key={find.n} editor={editor} initial={find.text} focus={find.focus} onClose={() => setFind(null)} canReplace={!readOnly} />}
          {onShowFolder && <NotePath noteId={noteId} folderId={folderId} onShow={onShowFolder} />}
          {/* the second note's bar lies over the note, as the path does */}
          {secondary && header && <div className="crumb-bar-hang has-bar">{header}</div>}
          <div className="editor-scroll" ref={scrollRef} onPointerDownCapture={onPointerDownCapture}>
            <SuggestTitleBar editor={editor} noteId={noteId} readOnly={readOnly} />
            {settingUp && (
              <MeetingSetup
                noteId={noteId}
                doc={doc}
                title={editor.state.doc.firstChild?.textContent ?? ''}
                onStart={() => setTimeout(() => editor.commands.setTextSelection(editor.state.doc.content.size - 1), 0)}
              />
            )}
            <MadeFromNote noteId={noteId} />
            <DailyAgenda noteId={noteId} onOpen={onFollowLink} />
            {/* The blank space below the text is part of the editable area (padding),
                so writing there with Scribble or tapping there behaves like the text. */}
            <EditorContent editor={editor} className={isEmpty ? 'is-empty' : ''} />
            {hasFields &&
              createPortal(
                <Suspense fallback={null}>
                  <NoteFields doc={doc} noteId={noteId} folderId={folderId} readOnly={readOnly} onOpenNote={onFollowLink} />
                </Suspense>,
                fieldsPlace,
              )}
            <div className="note-footer">
              <OrderNav noteId={noteId} folderId={folderId} onOpen={secondary ? onFollowLink : onOpenNote} />
              <LinkedFrom noteId={noteId} onOpen={onFollowLink} />
              <RelatedNotes noteId={noteId} onOpen={onFollowLink} />
            </div>
          </div>
          <WordCount noteId={noteId} folderId={folderId} />
          {reading && (
            <Suspense fallback={<div className="book-reader" />}>
              <BookReader key={reading.id} noteId={noteId} doc={doc} attachmentId={reading.id} name={reading.name} secondary={secondary} readOnly={readOnly} onTogglePanels={onTogglePanels} fullScreen={fullScreen} onClose={() => setOpenBook(noteId, null)} />
            </Suspense>
          )}
          <ItemCopyButton editor={editor} doc={doc} noteId={noteId} />
          <AiPillMenu editor={editor} noteId={noteId} />
          {tagChip && onOpenTag && (
            <button
              className="tag-chip-action"
              style={{ left: Math.min(tagChip.x, window.innerWidth - 230), top: tagChip.y + 6 }}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                setTagChip(null)
                onOpenTag(tagChip.tag)
              }}
            >
              Show notes tagged #{tagChip.tag}
            </button>
          )}
          {picker && (
            <LinkPicker
              currentNoteId={noteId}
              at={picker}
              onClose={() => {
                setPicker(null)
                editor.commands.focus()
              }}
              onPick={(n) => {
                const range = picker.range ?? { from: editor.state.selection.from, to: editor.state.selection.to }
                setPicker(null)
                editor
                  .chain()
                  .focus()
                  .insertContentAt(range, [{ type: 'noteLink', attrs: { noteId: n.id, title: n.title, label: n.label ?? '', item: n.item ?? '', find: n.find ?? '', auto: n.item ? true : null } }, { type: 'text', text: ' ' }])
                  .run()
              }}
            />
          )}
          {making && !readOnly && <MakeCards making={making} doc={doc} />}
          {contentsOpen && <NoteContents editor={editor} noteId={noteId} onClose={() => setContentsOpen(false)} />}
          {historyOpen && <VersionHistory noteId={noteId} onClose={() => setHistoryOpen(false)} />}
          {shareOpen && <ShareDialog noteId={noteId} onClose={() => setShareOpen(false)} />}
          {shareWithOpen && <ShareWithDialog item={{ kind: 'note', id: noteId }} name={editor.state.doc.firstChild?.textContent || 'this note'} onClose={() => setShareWithOpen(false)} />}
          {inkHere && <InkToolbar hideForPencil />}
          {inkHere && <PencilPalette />}
          {!readOnly && <PencilToolsButton drawingHere={drawingHere} hasDrawing={(id) => hasDrawing(editor, id)} />}
        </div>
      </UndoContext.Provider>
    </NoteContext.Provider>
  )
}

/** A new canvas at the cursor, opened full screen: artwork from the start, so never read as handwriting. `sprite`: with a pixel grid. */
function insertCanvas(editor: TiptapEditor, doc: Y.Doc, sprite = false) {
  if (!editor.chain().focus().insertCanvas().run()) return
  const id = inkUi.get().canvas
  if (!id) return
  if (sprite) return setGrid(doc, id, DEFAULT_GRID)
  doc.transact(() => {
    setCanvasData(doc, id, { art: true })
    getDrawingMeta(doc).set(id, { height: 750 })
  })
}

/** the books in this note */
function booksIn(editor: TiptapEditor): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = []
  editor.state.doc.descendants((n) => {
    if (n.type.name === 'file' && n.attrs.attachmentId && isBookFile(String(n.attrs.name ?? ''), String(n.attrs.mime ?? ''))) out.push({ id: n.attrs.attachmentId, name: String(n.attrs.name || 'Book') })
    return true
  })
  return out
}

/** this note holds the drawing */
function hasDrawing(editor: TiptapEditor, drawingId: string) {
  let found = false
  editor.state.doc.descendants((n) => {
    if (n.type.name === 'drawing' && n.attrs.drawingId === drawingId) found = true
    return !found
  })
  return found
}
