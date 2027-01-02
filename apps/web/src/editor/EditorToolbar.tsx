import { errorText, runJob } from '../lib/jobs'
import { addToShoppingList, ingredientsOf, isRecipeNote, scaleRecipe, servingsOf, stepsOf } from '../lib/recipe'
import { useFeature } from '../lib/features'
import { showActionToast, showToast } from '../lib/toast'
import { copyNoteLink } from '../lib/copyNoteLink'
import { apiUrl, authHeaders, isSyncConfigured } from '../lib/settings'
import { openBoard, useHasTimeline, useProjectOf } from '../lib/board'
import { canIndentAt } from './indent'
import { jumpFrom, jumpTo } from './noteJump'
import { headingsIn } from './headings'
import { useContext, Suspense, lazy, useEffect, useRef, useState, type RefObject } from 'react'
import { insertModel3d } from './model3d'
import { insertPicture } from './picture'
import { insertDrawn } from './codeBlocks'
import { cardsFromSelection, insertQuiz } from './flashcards'
import { openPresent } from '../lib/present'
import { insertTracker } from './tracker'
import { lineBeside } from './lineBetween'
import { Popover } from '../components/Popover'
import { MenuGroup } from '../components/MenuGroup'
import { useEditorState, type Editor } from '@tiptap/react'
import { BetweenHorizontalEnd, BetweenHorizontalStart, TableOfContents, ChartGantt, ArrowDownToLine, ArrowUpToLine, ChefHat, Eraser, Scale, ShoppingCart, BookOpen, Bold, Camera, ChevronDown, Copy, RefreshCw, ChevronLeft, IndentDecrease, IndentIncrease, List, ListOrdered, Users, Italic, ListChecks, Loader2, MoreHorizontal, PanelLeft, PanelLeftOpen, Paperclip, PenLine, Pin, PinOff, Redo2, ScanText, Sparkles, MessageCircleQuestion, Strikethrough, Trash2, Type, Underline, Highlighter, Palette, Undo2, ImagePlus, Download, ClipboardCopy, Bot, Cpu, Search, LayoutTemplate, ListTodo, WandSparkles, ScrollText, Link2, History, Printer, Table2, Globe, ScanLine, Lock, LockOpen, CircleCheck, RotateCcw, Tag, Box, Brush, Archive, ArrowDownWideNarrow, Layers, TrendingUp, SquareKanban, WholeWord, Workflow, Presentation } from 'lucide-react'
import { BookA, Gamepad2, MessageSquareWarning, Sigma } from 'lucide-react'
import { insertLesson } from './insertLesson'
import { saveWordHere } from './saveWord'
import { setNoteReadOnly, type ReadOnlyState } from '../lib/readOnly'
import { countingOf, getNotes, readNote, updateNote } from '@nodaro/core'
import { useUndoManager, useUndoState } from './undo'
import { checklistInfo, uncheckAll } from './checklistKind'
import { HIGHLIGHTS, TEXT_COLORS, highlight, highlightColor, lastHighlight, setTextColor, textColor } from './colors'
import { addFiles } from './addFiles'
import { copyNoteMarkdown, exportNoteMarkdown } from '../lib/noteBundle'
import { openCount } from '../lib/wordCount'
import { handAllToAi, startNow } from './aiTask'
import { finishedIn } from './aiShared'
import { putAwayFinished } from '../lib/putAway'
import { SORTED_HINT, keepSorted, sortedState } from '../lib/keepSorted'
import { putAwayView } from './holdPlace'
import { useYourAi } from '../lib/aiApps'
import { checkForUpdates } from '../lib/webImport'
import { NoteContext } from '../drawing/DrawingNode'
import { cleanUpSelection, compileNote, convertAllHandwriting, noteAction } from '../lib/ai'
import { workspaceDoc } from '../lib/workspace'
import { duplicateNote, newNoteFromTemplate, saveAsTemplate } from '../lib/templates'
import { trashNotes } from '../lib/noteActions'
import { ArchiveNoteItem } from '../components/ArchiveMenuItem'
import { scanIntoNote, scannerAvailable } from '../lib/scanner'
import { useStore } from '../lib/store'
import { askChat, closeAskChat, openAskChat } from '../lib/askChat'
import { suggestTitle } from './SuggestTitle'
import { openRefs, useRefs } from '../lib/refs'
import { Capacitor } from '@capacitor/core'
import { AudioRecorder } from './AudioRecorder'
import { STYLES, applyStyle, indent } from './editorStyles'
import { deleteColumnOrTable, deleteRowOrTable } from './removeBlock'

const isNativeApp = Capacitor.isNativePlatform()

interface Props {
  editor: Editor
  noteId: string
  folderId: string | null
  onOpenNote: (id: string, find?: string) => void
  onBack?: () => void
  onTogglePanels?: () => void
  fullScreen?: boolean
  /** open the find bar */
  onFind?: () => void
  /** insert a link to another note */
  onLinkNote?: () => void
  /** show the note's headings, to go to one */
  onContents?: () => void
  /** show earlier versions of the note */
  onHistory?: () => void
  /** share a read-only link */
  onShareLink?: () => void
  /** share with people (into their pools) */
  onShareWith?: () => void
  /** print / share as PDF */
  onPrint?: () => Promise<void>
  /** read only (the note, or a folder it's in): no editing buttons, only what leaves it as it is */
  readOnly?: ReadOnlyState
  /** what the note scrolls in: ⋯ goes to its bottom, or back to the top */
  scroller?: RefObject<HTMLElement | null>
}

type Chain = ReturnType<Editor['chain']>
const TABLE_ACTIONS: ('-' | { label: string; run: (c: Chain) => Chain; danger?: boolean; close?: boolean })[] = [
  { label: 'Add row above', run: (c) => c.addRowBefore() },
  { label: 'Add row below', run: (c) => c.addRowAfter() },
  { label: 'Add column left', run: (c) => c.addColumnBefore() },
  { label: 'Add column right', run: (c) => c.addColumnAfter() },
  '-',
  { label: 'Header row on/off', run: (c) => c.toggleHeaderRow() },
  { label: 'Merge or split cells', run: (c) => c.mergeOrSplit() },
  '-',
  { label: 'Delete row', run: (c) => c.command(({ state, dispatch }) => deleteRowOrTable(state, dispatch)), danger: true },
  { label: 'Delete column', run: (c) => c.command(({ state, dispatch }) => deleteColumnOrTable(state, dispatch)), danger: true },
  { label: 'Delete table', run: (c) => c.deleteTable(), danger: true, close: true },
]

const LISTS: { key: 'bullet' | 'numbered' | 'check' | 'list' | 'ai'; label: string; hint?: string; icon: typeof List }[] = [
  { key: 'bullet', label: 'Bulleted list', icon: List },
  { key: 'numbered', label: 'Numbered list', icon: ListOrdered },
  { key: 'check', label: 'To-do list', hint: 'Shows in Tasks', icon: ListChecks },
  { key: 'list', label: 'Checklist', hint: 'Shopping, packing – not tasks', icon: CircleCheck },
  { key: 'ai', label: 'AI Task List', hint: 'To-dos to hand to AI, shown as cards', icon: Bot },
]

// cook mode: loaded when a recipe is cooked (Recipes can be turned off, and most notes aren't recipes)
const CookMode = lazy(() => import('../components/CookMode').then((m) => ({ default: m.CookMode })))

export function EditorToolbar({ editor, noteId, folderId, onOpenNote, onBack, onTogglePanels, fullScreen, onFind, onLinkNote: linkNote, onContents, onHistory, onShareLink, onShareWith, onPrint, readOnly: ro, scroller }: Props) {
  const note = useContext(NoteContext)
  const readOnly = Boolean(ro?.readOnly)
  // read only: nothing offered that would change the note
  const onLinkNote = readOnly ? undefined : linkNote
  const um = useUndoManager()
  const yourAi = useYourAi()
  const { canUndo, canRedo } = useUndoState(um)
  const [menu, setMenu] = useState<'style' | 'more' | 'table' | 'lists' | 'format' | 'color' | null>(null)
  // the ⋯ menu's open submenu (one at a time); closed again whenever the menu closes
  const [sub, setSub] = useState<string | null>(null)
  // long notes only: the way to go from where you are
  const jump = menu === 'more' && scroller?.current ? jumpFrom(scroller.current) : null
  // (a title alone is nothing to choose from)
  const hasContents = menu === 'more' && Boolean(onContents) && headingsIn(editor.state.doc).length > 1
  const toggleSub = (g: string) => setSub((s) => (s === g ? null : g))
  useEffect(() => setSub(null), [menu])
  // the chat open on this note (the button shows it's on, and closes it)
  const chatOpen = useStore(askChat, (s) => Boolean(s.target?.noteId === noteId && !s.browsing && !s.hidden))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const styleBtn = useRef<HTMLButtonElement>(null)
  const moreBtn = useRef<HTMLButtonElement>(null)
  const tableBtn = useRef<HTMLButtonElement>(null)
  const listsBtn = useRef<HTMLButtonElement>(null)
  const formatBtn = useRef<HTMLButtonElement>(null)
  const colorBtn = useRef<HTMLButtonElement>(null)
  const photoRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      color: (e.getAttributes('textStyle').color as string | undefined) ?? null,
      highlight: e.isActive('highlight') ? ((e.getAttributes('highlight').color as string | undefined) ?? highlightColor('yellow')) : null,
      list: e.isActive('taskList') ? (({ list: 'list', ai: 'ai', todo: 'check' }) as const)[checklistInfo(e)?.kind ?? 'todo'] : e.isActive('orderedList') ? 'numbered' : e.isActive('bulletList') ? 'bullet' : null,
      ticked: checklistInfo(e)?.ticked ?? 0,
      canIndent: canIndentAt(e, 1),
      canOutdent: canIndentAt(e, -1),
      table: e.isActive('table'),
      style: e.isActive('heading', { level: 1 })
        ? 'Title'
        : e.isActive('heading', { level: 2 })
          ? 'Heading'
          : e.isActive('heading', { level: 3 })
            ? 'Subheading'
            : e.isActive('codeBlock')
              ? 'Monospaced'
              : 'Body',
    }),
  })

  const meta = getNotes(workspaceDoc).get(noteId)
  const pinned = meta ? readNote(meta).pinned : false
  const counted = Boolean(meta && countingOf(readNote(meta)))
  const refCount = useRefs(noteId).length
  // in a project: it has a board
  const project = useProjectOf(meta ? readNote(meta).folderId : null)
  const timeline = useHasTimeline(meta ? readNote(meta).folderId : null)
  const isTemplate = meta ? readNote(meta).template : false
  /** the web page it was imported from */
  const saved = meta ? readNote(meta).source : null
  // imported before the address was kept with the note: its "From … · imported …" line has it
  const fromLine = (): string | null => {
    let href: string | null = null
    let i = 0
    editor.state.doc.forEach((node) => {
      if (href || i++ > 8 || !/^From\b.*·\s*imported\s+\d{4}-\d\d-\d\d/.test(node.textContent.trim())) return
      node.descendants((n) => {
        const link = n.marks.find((mk) => mk.type.name === 'link')
        if (!href && link?.attrs.href) href = String(link.attrs.href)
      })
    })
    return href
  }
  const source = saved ?? (menu === 'more' ? fromLine() : null)

  // a recipe note (an "Ingredients" heading): its tools in the ⋯ menu
  const [cooking, setCooking] = useState<{ steps: string[]; ingredients: string[] } | null>(null)
  // Settings › General › Features: what's turned off leaves the toolbar and menus (notes that use it still show it)
  const recipesOn = useFeature('recipes')
  const model3dOn = useFeature('model3d')
  // (not in an encrypted note: the server can't read it, or put a picture in it)
  const picturesOn = useFeature('pictures') && !meta?.get('sealedMeta')
  const flashcardsOn = useFeature('flashcards')
  const trackersOn = useFeature('trackers')
  const chatOn = useFeature('chat')
  const recipe = recipesOn && menu === 'more' && isRecipeNote(editor)
  const title = (meta?.get('title') as string) ?? ''
  const scale = () => {
    const now = servingsOf(editor)
    const answer = window.prompt(now ? `How many servings? (the recipe makes ${now})` : 'Scale by how much? (2 doubles it, 0.5 halves it)', now ? String(now) : '2')
    if (answer === null) return
    const n = Number(answer.replace(',', '.'))
    if (!(n > 0) || n > 1000) return showToast('A number, please')
    if (now) scaleRecipe(editor, now, n)
    else scaleRecipe(editor, 1, n)
    showToast(now ? `Scaled to ${n} servings` : `Scaled ×${n}`)
  }
  const shop = () =>
    run('Adding to the shopping list…', async () => {
      const r = await addToShoppingList(editor, title)
      showActionToast(`Added ${r.added} ingredient${r.added === 1 ? '' : 's'} to your shopping list`, 'Open', () => onOpenNote(r.noteId))
    })
  const cook = () => {
    const steps = stepsOf(editor).map((s) => s.text)
    if (!steps.length) return showToast('No numbered steps found under a “Steps” or “Instructions” heading')
    setCooking({ steps, ingredients: ingredientsOf(editor).map((i) => i.text) })
  }
  // Tidy with AI: the website's leftovers taken out (on the server: tidy.ts) – and put back with Undo
  const tidy = () =>
    run('Tidying…', async () => {
      const j = await runJob({ kind: 'page-tidy', noteId, title: 'Tidy with AI', input: {} })
      if (j.status === 'failed') throw new Error(j.error ?? 'Couldn’t tidy it')
      const r = (j.result ?? {}) as { removed?: string[]; versionId?: number | null; refused?: string }
      if (r.refused) return showToast(r.refused)
      const n = r.removed?.length ?? 0
      if (!n || !r.versionId) return showToast('Nothing needed taking out')
      showToast(
        `Took out ${n} block${n === 1 ? '' : 's'} of website leftovers`,
        () => void fetch(apiUrl(`/api/notes/${noteId}/versions/${r.versionId}/restore`), { method: 'POST', headers: authHeaders() }).catch(() => showToast('Couldn’t put it back')),
        10_000,
      )
    })

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(null)
    }
  }

  const onFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length) void addFiles(editor, files)
  }

  const noteTitle = () => ((meta?.get('title') as string) || 'Note')

  /** the note as Markdown on the clipboard, with the text read from its handwriting, pictures and recordings */
  const copyMarkdown = async () => {
    const b = await copyNoteMarkdown(noteId, noteTitle())
    const pics = (b.md.match(/\[(Picture|Drawing)[:\]]/g) ?? []).length + (b.md.match(/> ✍️/g) ?? []).length
    showToast(pics ? 'Copied as Markdown. For the pictures too, use Export Markdown.' : 'Copied as Markdown')
  }

  /** the note as Markdown with its pictures and files: the share sheet in the iOS app, a zip (or the lone .md) on the web */
  const exportMarkdown = async () => {
    const b = await exportNoteMarkdown(noteId, noteTitle())
    if (b.as === 'zip') showToast(`Saved “${b.title}.zip”: the note and its ${b.files.length} file${b.files.length === 1 ? '' : 's'}`)
    if (b.missing) showToast(`${b.missing} picture${b.missing === 1 ? '' : 's'} or file${b.missing === 1 ? ' isn’t' : 's aren’t'} on this device yet, so ${b.missing === 1 ? 'it was' : 'they were'} left out`)
  }

  return (
    <div className="editor-toolbar" onPointerDown={(e) => (e.target as HTMLElement).closest('button') && e.preventDefault()}>
      {cooking && (
        <Suspense fallback={null}>
          <CookMode title={title} steps={cooking.steps} ingredients={cooking.ingredients} onClose={() => setCooking(null)} />
        </Suspense>
      )}
      {onTogglePanels && (
        <button
          className="tb"
          onClick={onTogglePanels}
          aria-label={fullScreen ? 'Show notes' : 'Hide panels'}
          title={fullScreen ? 'Show folders and notes' : 'Hide folders / full screen'}
        >
          {fullScreen ? <PanelLeftOpen size={20} /> : <PanelLeft size={20} />}
        </button>
      )}
      {onBack && (
        <button className="tb back" onClick={onBack} aria-label="Back">
          <ChevronLeft size={22} />
        </button>
      )}
      {/* the middle buttons scroll sideways when space is short; navigation
          (left) and AI + ⋯ (right) always stay in view */}
      {readOnly && (
        <div className="tb-scroll">
          <span className="read-only-badge" title={ro?.by === 'folder' ? `Read only, like everything in “${ro.folderName}” – ⋯ › Make editable to change it` : 'Read only – ⋯ › Make editable to change it'}>
            <Lock size={14} /> Read only
          </span>
        </div>
      )}
      {!readOnly && (
      <div className="tb-scroll">
      <button className="tb undo" onClick={() => um?.undo()} disabled={!canUndo} aria-label="Undo" title="Undo (⌘Z)">
        <Undo2 size={20} />
      </button>
      <button className="tb hide-xs" onClick={() => um?.redo()} disabled={!canRedo} aria-label="Redo" title="Redo (⇧⌘Z)">
        <Redo2 size={20} />
      </button>
      <span className="sep" />

      <button
        ref={styleBtn}
        className={`tb${menu === 'style' ? ' on' : ''}`}
        onClick={() => setMenu(menu === 'style' ? null : 'style')}
        title="Text style"
      >
        <Type size={20} />
        <span className="tb-label">{state.style}</span>
      </button>
      {menu === 'style' && (
        <Popover anchorRef={styleBtn} onClose={() => setMenu(null)} keepFocus>
          {STYLES.map((s) => (
            <button key={s.key} className={s.className} onClick={() => applyStyle(editor, s.key)}>
              {s.label}
            </button>
          ))}
        </Popover>
      )}
      <button className={`tb${state.bold ? ' on' : ''}`} onClick={() => editor.chain().focus().toggleBold().run()} aria-label="Bold">
        <Bold size={18} />
      </button>
      <button className={`tb hide-xs${state.italic ? ' on' : ''}`} onClick={() => editor.chain().focus().toggleItalic().run()} aria-label="Italic">
        <Italic size={18} />
      </button>
      <button className={`tb hide-md${state.underline ? ' on' : ''}`} onClick={() => editor.chain().focus().toggleUnderline().run()} aria-label="Underline">
        <Underline size={18} />
      </button>
      <button className={`tb hide-md${state.strike ? ' on' : ''}`} onClick={() => editor.chain().focus().toggleStrike().run()} aria-label="Strikethrough">
        <Strikethrough size={18} />
      </button>
      <button
        className={`tb hide-sm${state.highlight ? ' on' : ''}`}
        onClick={() => highlight(editor)}
        aria-label="Highlight"
        title="Highlight (⌘⇧H) – again takes it off"
      >
        <Highlighter size={18} />
        <span className="tb-swatch" style={{ background: highlightColor(lastHighlight()) }} />
      </button>
      <button
        ref={colorBtn}
        className={`tb hide-md${menu === 'color' ? ' on' : ''}`}
        onClick={() => setMenu(menu === 'color' ? null : 'color')}
        aria-label="Text and highlight colours"
        title="Text and highlight colours"
      >
        <Palette size={18} />
        {state.color && <span className="tb-swatch" style={{ background: state.color }} />}
      </button>
      {menu === 'color' && (
        <Popover anchorRef={colorBtn.current?.offsetParent ? colorBtn : formatBtn} onClose={() => setMenu(null)} keepFocus>
          <div className="color-panel">
            <div className="menu-label">Highlight</div>
            <div className="swatches">
              {HIGHLIGHTS.map((h) => (
                <button
                  key={h.key}
                  className={`swatch hl${state.highlight === highlightColor(h.key) ? ' on' : ''}`}
                  style={{ background: highlightColor(h.key) }}
                  onClick={() => highlight(editor, h.key)}
                  aria-label={`${h.label} highlight`}
                  title={h.label}
                />
              ))}
              <button className="swatch none" disabled={!state.highlight} onClick={() => editor.chain().focus().unsetHighlight().run()} aria-label="No highlight" title="No highlight" />
            </div>
            <div className="menu-label">Text colour</div>
            <div className="swatches">
              <button className={`swatch text${!state.color ? ' on' : ''}`} onClick={() => setTextColor(editor, null)} aria-label="Default colour" title="Default">
                A
              </button>
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.key}
                  className={`swatch text${state.color === textColor(c.key) ? ' on' : ''}`}
                  style={{ color: textColor(c.key) }}
                  onClick={() => setTextColor(editor, c.key)}
                  aria-label={`${c.label} text`}
                  title={c.label}
                >
                  A
                </button>
              ))}
            </div>
          </div>
        </Popover>
      )}
      {/* narrower: what doesn't fit (hide-md, hide-sm, hide-xs) is a tap away, in one panel */}
      <button
        ref={formatBtn}
        className={`tb show-sm${menu === 'format' ? ' on' : ''}`}
        onClick={() => setMenu(menu === 'format' ? null : 'format')}
        aria-label="More formatting"
        title="More formatting"
      >
        <ChevronDown size={18} />
      </button>
      {menu === 'format' && (
        <Popover anchorRef={formatBtn} onClose={() => setMenu(null)} keepFocus>
          <div className="format-panel">
            {[
              { label: 'Italic', icon: Italic, on: state.italic, run: () => editor.chain().focus().toggleItalic().run() },
              { label: 'Underline', icon: Underline, on: state.underline, run: () => editor.chain().focus().toggleUnderline().run() },
              { label: 'Strike', icon: Strikethrough, on: state.strike, run: () => editor.chain().focus().toggleStrike().run() },
              { label: 'Highlight', icon: Highlighter, on: Boolean(state.highlight), run: () => highlight(editor) },
              { label: 'Colours', icon: Palette, on: Boolean(state.color), run: () => setTimeout(() => setMenu('color')) },
              { label: 'Bulleted', icon: List, on: state.list === 'bullet', run: () => applyStyle(editor, 'bullet') },
              { label: 'Numbered', icon: ListOrdered, on: state.list === 'numbered', run: () => applyStyle(editor, 'numbered') },
              { label: 'To-do', icon: ListChecks, on: state.list === 'check', run: () => applyStyle(editor, 'check') },
              { label: 'Checklist', icon: CircleCheck, on: state.list === 'list', run: () => applyStyle(editor, 'list') },
              { label: 'AI Task List', icon: Bot, on: state.list === 'ai', run: () => applyStyle(editor, 'ai') },
              { label: 'Outdent', icon: IndentDecrease, disabled: !state.canOutdent, run: () => indent(editor, -1) },
              { label: 'Indent', icon: IndentIncrease, disabled: !state.canIndent, run: () => indent(editor, 1) },
              { label: state.table ? 'Table…' : 'Table', icon: Table2, on: state.table, run: () => (state.table ? setTimeout(() => setMenu('table')) : editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()) },
              { label: 'Coloured box', icon: MessageSquareWarning, run: () => applyStyle(editor, 'box') },
              { label: 'Formula', icon: Sigma, run: () => insertDrawn(editor, 'math') },
              { label: 'Diagram', icon: Workflow, run: () => insertDrawn(editor, 'mermaid') },
              { label: 'Line above', icon: BetweenHorizontalEnd, run: () => lineBeside(editor, 'above') },
              { label: 'Line below', icon: BetweenHorizontalStart, run: () => lineBeside(editor, 'below') },
              { label: 'Redo', icon: Redo2, disabled: !canRedo, run: () => um?.redo() },
              { label: 'Camera', icon: Camera, run: () => cameraRef.current?.click() },
              ...(model3dOn ? [{ label: '3D model', icon: Box, run: () => insertModel3d(editor) }] : []),
              ...(picturesOn ? [{ label: 'Make picture', icon: Brush, run: () => insertPicture(editor) }] : []),
              ...(flashcardsOn && note ? [{ label: 'Save word', icon: BookA, run: () => saveWordHere(editor, noteId, note.doc) }] : []),
              ...(flashcardsOn ? [{ label: 'Flash cards', icon: Layers, run: () => cardsFromSelection(editor, noteId) }, { label: 'Quiz', icon: ListTodo, run: () => insertQuiz(editor) }] : []),
              { label: 'Lesson or game', icon: Gamepad2, run: () => insertLesson(editor) },
              ...(trackersOn ? [{ label: 'Tracker', icon: TrendingUp, run: () => insertTracker(editor) }] : []),
            ].map((b: { label: string; icon: typeof Box; on?: boolean; disabled?: boolean; run: () => void }) => (
              <button
                key={b.label}
                className={b.on ? 'on' : ''}
                disabled={b.disabled}
                onClick={() => {
                  setMenu(null)
                  b.run()
                }}
              >
                <b.icon size={18} />
                <span>{b.label}</span>
              </button>
            ))}
          </div>
        </Popover>
      )}
      <button
        ref={listsBtn}
        className={`tb${state.list || menu === 'lists' ? ' on' : ''}`}
        onClick={() => setMenu(menu === 'lists' ? null : 'lists')}
        aria-label="Lists and indent"
        title="Bulleted, numbered and check lists; indent"
      >
        {state.list === 'bullet' ? <List size={20} /> : state.list === 'numbered' ? <ListOrdered size={20} /> : state.list === 'list' ? <CircleCheck size={20} /> : state.list === 'ai' ? <Bot size={20} /> : <ListChecks size={20} />}
      </button>
      {menu === 'lists' && (
        <Popover anchorRef={listsBtn} onClose={() => setMenu(null)} keepFocus>
          {LISTS.map((l) => (
            <button key={l.key} className={state.list === l.key ? 'checked' : ''} onClick={() => (applyStyle(editor, l.key), setMenu(null))} title={l.hint}>
              <l.icon size={16} /> {l.label}
            </button>
          ))}
          {(state.list === 'check' || state.list === 'list' || state.list === 'ai') && (
            <button disabled={!state.ticked} onClick={() => (uncheckAll(editor), setMenu(null))} title="Untick every item – ready to use again">
              <RotateCcw size={16} /> Uncheck all
            </button>
          )}
          <div className="menu-sep" />
          <button disabled={!state.canIndent} onClick={() => indent(editor, 1)}>
            <IndentIncrease size={16} /> Indent <span className="menu-shortcut">Tab</span>
          </button>
          <button disabled={!state.canOutdent} onClick={() => indent(editor, -1)}>
            <IndentDecrease size={16} /> Outdent <span className="menu-shortcut">⇧Tab</span>
          </button>
        </Popover>
      )}
      {/* in a list: indent / outdent right here (always in the lists menu too) */}
      {state.list && (
        <>
          <button className="tb hide-xs hide-tight" disabled={!state.canOutdent} onClick={() => indent(editor, -1)} aria-label="Outdent" title="Outdent (⇧Tab)">
            <IndentDecrease size={19} />
          </button>
          <button className="tb hide-xs hide-tight" disabled={!state.canIndent} onClick={() => indent(editor, 1)} aria-label="Indent" title="Indent (Tab)">
            <IndentIncrease size={19} />
          </button>
        </>
      )}
      <button
        ref={tableBtn}
        className={`tb hide-xs${state.table || menu === 'table' ? ' on' : ''}`}
        onClick={() => {
          if (!state.table) {
            editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
            return
          }
          setMenu(menu === 'table' ? null : 'table')
        }}
        aria-label={state.table ? 'Table options' : 'Insert table'}
        title={state.table ? 'Rows, columns and table options' : 'Insert table'}
      >
        <Table2 size={19} />
      </button>
      {menu === 'table' && (
        <Popover anchorRef={tableBtn.current?.offsetParent ? tableBtn : formatBtn} onClose={() => setMenu(null)} keepFocus>
          {TABLE_ACTIONS.map((a, i) =>
            a === '-' ? (
              <div key={i} className="menu-sep" />
            ) : (
              <button
                key={a.label}
                className={a.danger ? 'danger' : undefined}
                onClick={() => {
                  a.run(editor.chain().focus()).run()
                  if (a.close) setMenu(null)
                }}
              >
                {a.label}
              </button>
            ),
          )}
        </Popover>
      )}
      <span className="sep" />

      <button className="tb" onClick={() => editor.chain().focus().insertDrawing().run()} aria-label="Add drawing" title="Add drawing">
        <PenLine size={20} />
      </button>
      <button className="tb" onClick={() => photoRef.current?.click()} aria-label="Add photo or video" title="Add photo, screenshot or video (or paste)">
        <ImagePlus size={20} />
      </button>
      {scannerAvailable() && (
        <button
          className="tb"
          onClick={() => run('Scanning…', () => scanIntoNote(editor, noteId))}
          aria-label="Scan document"
          title="Scan a document (pages are found, cropped and straightened)"
        >
          <ScanLine size={20} />
        </button>
      )}
      <button className="tb hide-md" onClick={() => cameraRef.current?.click()} aria-label="Take photo" title="Take photo">
        <Camera size={20} />
      </button>
      {model3dOn && (
        <button className="tb hide-md" onClick={() => insertModel3d(editor)} aria-label="3D model" title="3D model (describe it and your AI designs it)">
          <Box size={20} />
        </button>
      )}
      {picturesOn && (
        <button className="tb hide-md" onClick={() => insertPicture(editor)} aria-label="Make a picture" title="Make a picture (describe it and an AI makes it)">
          <Brush size={20} />
        </button>
      )}
      {flashcardsOn && (
        <button className="tb hide-md" onClick={() => cardsFromSelection(editor, noteId)} aria-label="Flash cards" title="Flash cards or a quiz: from the selected text, or new">
          <Layers size={20} />
        </button>
      )}
      {flashcardsOn && note && (
        <button className="tb hide-md" onClick={() => saveWordHere(editor, noteId, note.doc)} aria-label="Save word" title="Save the selected word, or the one the cursor is in, to your words to remember">
          <BookA size={20} />
        </button>
      )}
      <AudioRecorder editor={editor} noteId={noteId} onError={setError} />
      <button className="tb" onClick={() => fileRef.current?.click()} aria-label="Attach file" title="Attach file">
        <Paperclip size={20} />
      </button>
      <input ref={photoRef} type="file" accept="image/*,video/*" multiple hidden onChange={onFiles} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onFiles} />
      <input ref={fileRef} type="file" multiple hidden onChange={onFiles} />
      </div>
      )}

      {busy && <Loader2 size={18} className="spin" aria-label={busy} />}
      {(chatOn || chatOpen) && (
        <button
          className={`tb${chatOpen ? ' on' : ''}`}
          title={chatOpen ? 'Hide the chat' : 'Chat with AI about this note'}
          aria-label={chatOpen ? 'Hide the chat' : 'Chat about this note'}
          aria-pressed={chatOpen}
          onClick={() => (chatOpen ? closeAskChat() : openAskChat({ noteId, title: (meta?.get('title') as string) ?? '' }))}
        >
          <MessageCircleQuestion size={20} />
        </button>
      )}
      <button ref={moreBtn} className={`tb${menu === 'more' ? ' on' : ''}`} onClick={() => setMenu(menu === 'more' ? null : 'more')} aria-label="More">
        <MoreHorizontal size={20} />
      </button>
      {menu === 'more' && (
        <Popover anchorRef={moreBtn} align="right" onClose={() => setMenu(null)}>
            {hasContents && (
              <button onClick={() => (setMenu(null), onContents?.())} title="This note’s headings: go to one, or copy a link to it">
                <TableOfContents size={16} /> Contents…
              </button>
            )}
            {jump && (
              <>
                <button onClick={() => (setMenu(null), scroller?.current && jumpTo(scroller.current, jump))}>
                  {jump === 'top' ? <ArrowUpToLine size={16} /> : <ArrowDownToLine size={16} />} {jump === 'top' ? 'Back to the top' : 'Go to the bottom'}{' '}
                  <span className="menu-shortcut">{jump === 'top' ? '⌘↑' : '⌘↓'}</span>
                </button>
              </>
            )}
            {(jump || hasContents) && <div className="menu-sep" />}
            {ro && (
              <>
                <button
                  className={readOnly ? 'checked' : ''}
                  onClick={() => (setMenu(null), setNoteReadOnly(noteId, ro, !readOnly))}
                  title={readOnly ? 'Allow editing this note again' : 'Nothing in this note can be changed by accident until you make it editable again'}
                >
                  {readOnly ? <LockOpen size={16} /> : <Lock size={16} />}
                  <span>
                    {readOnly ? (ro.folderId ? 'Make this note editable' : 'Make editable') : ro.folderId && ro.own === false ? 'Make read only again' : 'Make read only'}
                    {readOnly && ro.folderId && <span className="menu-sub">“{ro.folderName}” stays read only</span>}
                    {!readOnly && ro.folderId && ro.own === false && <span className="menu-sub">Like the rest of “{ro.folderName}”</span>}
                  </span>
                </button>
                <div className="menu-sep" />
              </>
            )}
            {onLinkNote && (
              <button
                onClick={() => {
                  setMenu(null)
                  onLinkNote()
                }}
              >
                <Link2 size={16} /> Link to note… <span className="menu-shortcut">[[</span>
              </button>
            )}
            {onFind && (
              <button
                onClick={() => {
                  setMenu(null)
                  onFind()
                }}
              >
                <Search size={16} /> Find in note <span className="menu-shortcut">⌘F</span>
              </button>
            )}
            {isSyncConfigured() && project && (
              <button onClick={() => (setMenu(null), openBoard({ noteId }))} title={`This note’s to-dos as cards, in the columns of “${project.name}”`}>
                <SquareKanban size={16} /> Board…
              </button>
            )}
            {isSyncConfigured() && project && (
              <button onClick={() => (setMenu(null), openBoard({ noteId }, 'flow'))} title="What waits for what among this note’s to-dos, and what to do first">
                <Workflow size={16} /> Flow…
              </button>
            )}
            {isSyncConfigured() && timeline && (
              <button onClick={() => (setMenu(null), openBoard({ noteId }, 'timeline'))} title="This note’s to-dos as bars from their start to their due date">
                <ChartGantt size={16} /> Timeline…
              </button>
            )}
            <button onClick={() => (setMenu(null), openPresent('note', noteId))} title="This note as slides, over the whole screen: a new one at each heading, or where you end one: type / and “slide” in the note">
              <Presentation size={16} /> Present
            </button>
            <button onClick={() => updateNote(workspaceDoc, noteId, { pinned: !pinned })}>
              {pinned ? <PinOff size={16} /> : <Pin size={16} />} {pinned ? 'Unpin' : 'Pin to top'}
            </button>
            {onHistory && (
              <button
                onClick={() => {
                  setMenu(null)
                  onHistory()
                }}
              >
                <History size={16} /> Version history…
              </button>
            )}
            <button className={counted ? 'checked' : ''} onClick={() => (setMenu(null), openCount({ kind: 'note', id: noteId }))} title="How many words this note has, with a goal if you like">
              <WholeWord size={16} /> Word count…
            </button>
            <div className="menu-sep" />
            <MenuGroup icon={<Sparkles size={16} />} label="AI" open={sub === 'ai'} onToggle={() => toggleSub('ai')}>
              <button
                disabled={Boolean(busy)}
                title="Compile into a clean document with AI (handwriting + typing)"
                onClick={() => (setMenu(null), void run('Compiling…', async () => onOpenNote(await compileNote(editor, noteId))))}
              >
                <Sparkles size={16} /> Compile into a clean document
              </button>
              {!readOnly && (
                <>
                  <button onClick={() => (setMenu(null), void run('Summarising…', () => noteAction(editor, noteId, 'summary')))}>
                    <ScrollText size={16} /> Summarise note
                  </button>
                  <button onClick={() => (setMenu(null), void run('Finding to-dos…', () => noteAction(editor, noteId, 'todos')))}>
                    <ListTodo size={16} /> Extract to-dos
                  </button>
                  <button onClick={() => (setMenu(null), void run('Asking…', () => suggestTitle(noteId)))} title="A title and #tags from your AI – shown above the note to use or leave">
                    <Tag size={16} /> Suggest a title and tags
                  </button>
                  <button onClick={() => (setMenu(null), void run('Cleaning up…', () => cleanUpSelection(editor, noteId)))} title="Fix spelling, grammar and clarity of the selected text">
                    <WandSparkles size={16} /> Clean up wording{editor.state.selection.empty ? ' (select text first)' : ''}
                  </button>
                  <button
                    onClick={() =>
                      run('Converting handwriting…', async () => {
                        const { converted, errors } = await convertAllHandwriting(editor, noteId, note!.doc)
                        if (!converted && !errors.length) throw new Error('This note has no handwriting to convert.')
                        if (errors.length) throw new Error(`Converted ${converted} drawing(s); ${errors.length} failed: ${errors[0]}`)
                      })
                    }
                  >
                    <ScanText size={16} /> Convert all handwriting to text
                  </button>
                </>
              )}
              {source && !readOnly && (
                <button onClick={() => (setMenu(null), void tidy())} title="Take out the website’s leftovers – share buttons, ratings, ads, newsletter boxes. Nothing is rewritten; Undo puts it back.">
                  <Eraser size={16} /> Tidy with AI
                </button>
              )}
              <button onClick={() => (setMenu(null), openRefs(noteId))} title="The notes Ask reads with this one (the documents it refers to) – add, import, remove">
                <BookOpen size={16} /> References…{refCount > 0 && <span className="menu-shortcut">{refCount}</span>}
              </button>
            </MenuGroup>
            {!readOnly && (
              <MenuGroup icon={<Bot size={16} />} label="AI to-dos" open={sub === 'todos'} onToggle={() => toggleSub('todos')}>
                <button
                  onClick={() => {
                    setMenu(null)
                    const n = handAllToAi(editor)
                    if (n) showActionToast(`${n} to-do${n === 1 ? ' is' : 's are'} ready for AI`, 'Start now', () => void startNow())
                    else showToast('No open to-dos to hand to AI (checklists you tick through stay yours)')
                  }}
                >
                  <Bot size={16} /> Hand open to-dos to AI
                </button>
                {yourAi && (
                  <button
                    onClick={() => {
                      setMenu(null)
                      const n = handAllToAi(editor, true)
                      showToast(n ? `Your AI is on ${n === 1 ? 'it' : `${n} to-dos`} – it reports back in the note` : 'No open to-dos to hand over (checklists you tick through stay yours)')
                    }}
                  >
                    <Cpu size={16} /> Hand open to-dos to your AI
                  </button>
                )}
                {finishedIn(editor.state.doc).count > 0 && (
                  <button onClick={() => (setMenu(null), void putAwayFinished(noteId, undefined, putAwayView(editor)))} title="Moves done and dropped AI to-dos to “Finished AI prompts” (a note per day); a line with links stays here">
                    <Archive size={16} /> Put away finished AI to-dos
                  </button>
                )}
                {sortedState(noteId) !== null && (
                  <button role="menuitemcheckbox" aria-checked={sortedState(noteId)!} className={sortedState(noteId) ? 'checked' : ''} onClick={() => (setMenu(null), keepSorted(noteId, !sortedState(noteId)))}>
                    <ArrowDownWideNarrow size={16} />
                    <span>
                      Keep AI to-dos sorted
                      <span className="menu-sub">{SORTED_HINT}</span>
                    </span>
                  </button>
                )}
              </MenuGroup>
            )}
            {recipe && (
              <MenuGroup icon={<ChefHat size={16} />} label="Recipe" open={sub === 'recipe'} onToggle={() => toggleSub('recipe')}>
                <button onClick={() => (setMenu(null), cook())}>
                  <ChefHat size={16} /> Cook mode
                </button>
                {!readOnly && (
                  <button onClick={() => (setMenu(null), scale())}>
                    <Scale size={16} /> Scale servings…
                  </button>
                )}
                <button onClick={() => (setMenu(null), void shop())}>
                  <ShoppingCart size={16} /> Add ingredients to shopping list
                </button>
              </MenuGroup>
            )}
            {(onShareWith || onShareLink) && (
              <MenuGroup icon={<Users size={16} />} label="Share" open={sub === 'share'} onToggle={() => toggleSub('share')}>
                {onShareWith && (
                  <button
                    onClick={() => {
                      setMenu(null)
                      onShareWith()
                    }}
                  >
                    <Users size={16} /> Share with…
                  </button>
                )}
                {onShareLink && (
                  <button
                    onClick={() => {
                      setMenu(null)
                      onShareLink()
                    }}
                  >
                    <Globe size={16} /> Share a read-only link…
                  </button>
                )}
              </MenuGroup>
            )}
            <MenuGroup icon={<Download size={16} />} label="Export" open={sub === 'export'} onToggle={() => toggleSub('export')}>
              {onPrint && (
                <button
                  onClick={() => {
                    setMenu(null)
                    void run('Preparing PDF…', onPrint)
                  }}
                >
                  <Printer size={16} /> {isNativeApp ? 'Share as PDF…' : 'Print / Save as PDF…'}
                </button>
              )}
              <button onClick={() => (setMenu(null), void run('Copying…', copyMarkdown))}>
                <ClipboardCopy size={16} /> Copy as Markdown
              </button>
              <button onClick={() => (setMenu(null), void run('Exporting…', exportMarkdown))}>
                <Download size={16} /> Export Markdown
              </button>
              {note && (
                <button onClick={() => (setMenu(null), void run('Exporting…', async () => {
                  const { exportPowerPoint } = await import('../lib/powerPoint')
                  const missing = await exportPowerPoint(note.doc, noteTitle())
                  if (missing) showToast('Some pictures were unavailable and were left out.')
                }))}>
                  <Download size={16} /> Export PowerPoint
                </button>
              )}
            </MenuGroup>
            <MenuGroup icon={<Copy size={16} />} label="Copy & templates" open={sub === 'note'} onToggle={() => toggleSub('note')}>
              <button onClick={() => (setMenu(null), void run('Copying…', async () => (await copyNoteLink(noteId, noteTitle()), showToast('Link copied: paste it into a note, or anywhere for its web address'))))}>
                <Link2 size={16} /> Copy link
              </button>
              <button onClick={() => (setMenu(null), void run('Duplicating…', async () => onOpenNote(await duplicateNote(noteId))))}>
                <Copy size={16} /> Duplicate note
              </button>
              {isTemplate ? (
                <>
                  <button onClick={() => run('Creating note…', async () => onOpenNote(await newNoteFromTemplate(noteId, null)))}>
                    <LayoutTemplate size={16} /> New note from this template
                  </button>
                  <button onClick={() => updateNote(workspaceDoc, noteId, { template: false })}>
                    <LayoutTemplate size={16} /> Turn into a normal note
                  </button>
                </>
              ) : (
                <button onClick={() => run('Saving template…', async () => void (await saveAsTemplate(noteId)))}>
                  <LayoutTemplate size={16} /> Save as template
                </button>
              )}
              {source && !readOnly && (
                <button onClick={() => (setMenu(null), void checkForUpdates({ noteId }))} title={`Fetch ${source} again and bring this note up to date if the page changed`}>
                  <RefreshCw size={16} /> Check page for updates
                </button>
              )}
            </MenuGroup>
            <div className="menu-sep" />
            <ArchiveNoteItem noteId={noteId} onDone={() => setMenu(null)} />
            <button className="danger" onClick={() => trashNotes([noteId])}>
              <Trash2 size={16} /> Move to Trash
            </button>
        </Popover>
      )}
      {error && (
        <div className="toolbar-error" onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </div>
  )
}

