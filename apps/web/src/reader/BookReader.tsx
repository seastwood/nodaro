import { PageClock, recordTime } from '../lib/readingStats'
import { deviceId } from '../lib/readingPlaces'
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, BookA, Bookmark as BookmarkIcon, BookOpen, Check, ChevronLeft, ChevronRight, Copy, Layers, List, ListChecks, Loader2, MessageCircleQuestion, Minus, Pause, PanelLeft, PanelLeftOpen, PenLine, Play, Plus, Quote as QuoteIcon, Search, SkipBack, SkipForward, Sparkles, Square, StickyNote, TextSelect, Trash2, Undo2, Volume2, X } from 'lucide-react'
import type * as Y from 'yjs'
import { BOOKS_FIELD, BOOK_INK, getNotes, markBook, newId, noteDocName, readNote, readsRightToLeft } from '@nodaro/core'
import { announce } from '../lib/announce'
import { api } from '../lib/api'
import { makeCards as makeCardsFrom } from '../lib/cardMaker'
import { askAboutBook, type BookRef } from '../lib/askChat'
import { keptBlob } from '../lib/attachments'
import { reopenMetaDb } from '../lib/db'
import { ensureBookText, isEncryptedNote, whyNoAi } from '../lib/bookText'
import {
  MARK_COLORS,
  MARK_TEXT,
  bookKey,
  bookmarksOf,
  drawingOf,
  hasInk,
  highlightsOf,
  keepMarkColor,
  lastMarkColor,
  listBookmarks,
  listHighlights,
  onPlaces,
  pageInk,
  passageInk,
  passageToShow,
  placesArrived,
  readPlaces,
  removeHighlight,
  savePlace,
  type Bookmark,
  type Highlight,
  type MarkColor,
  type ReadingPlace,
} from '../lib/books'
import { registerCommands } from '../lib/commands'
import { buttonName, controller, padButtons, padFocus, padIsIn, registerPad, type PadUser } from '../lib/controller'
import type { Way } from '../lib/padMove'
import { jumpTo, noteInUse, pageKeyTaken, setNoteInUse } from '../editor/noteJump'
import { addQuote, copyQuote, quoteTarget } from '../lib/quoteInto'
import { InkToolbar } from '../drawing/InkToolbar'
import { PencilPalette } from '../drawing/PencilPalette'
import { inkUi, useInkUi } from '../drawing/toolState'
import { UndoContext } from '../editor/undo'
import { useSettings } from '../lib/settings'
import { hideKeyboardIfTyping } from '../lib/keyboard'
import { useFeature } from '../lib/features'
import { errorText, trackJob, waitJob } from '../lib/jobs'
import { silentModeMutes } from '../lib/speechAudio'
import { synth } from '../lib/voice'
import { useStore } from '../lib/store'
import { sync } from '../lib/sync'
import { showActionToast, showToast } from '../lib/toast'
import { getWorkspace, unlockedFolders, workspaceDoc } from '../lib/workspace'
import type { Book, Place, SearchHit, TocItem, View } from './foliate/view.js'
import { collapse, compare } from './foliate/epubcfi.js'
import { PageInk, PassageInk, samePages, tapInPage, useInkHistory } from './bookInk'
import { saveWord } from '../lib/words'
import { WordLookup } from './WordLookup'
import { bareWord } from '../lib/wordText'
import { drawMark, inBookOrder, passageText, sentenceOf, sharedText, type MarkLook, type Quote } from './highlights'
import { infoOf, openBookFile, plain } from './openBook'
import { recordBook } from '../lib/bookDetails'
import { asBookFile } from '../lib/bookFile'
import { RATES, ReadAloud, canSpeak, sentencesOf, startOn, voiceFor, voicesFor, type AloudState, type Sentence } from './readAloud'
import { WordCursor } from './pickWords'
import { hasText } from './words'
import { ChapterCard, ChapterQuizSheet, useChapterQuiz } from './chapterQuiz'
import type { Seen } from './chapterWatch'
import { MARGINS, SIZES, chapterCss, look, resize as resizeText, setLook, sizeNear, type Look } from './look'

/** where to look when nothing is heard: said once each time the app is opened */
let toldOfSilence = false

type PanelTab = 'contents' | 'highlights' | 'bookmarks' | 'search'
const pct = (f: number) => `${Math.round(f * 100)}%`
/** how much larger than the screen a page of a comic gets, and by a double tap */
const ZOOM_MAX = 6
const ZOOM_TAP = 2.2
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * The book reader: a book over the note it's in (see lib/books.ts for where things are kept, and
 * safeBook.ts for why a chapter is never shown as it comes). The engine is foliate-js: it lays the
 * chapters out as pages, keeps the place when the size changes, and finds text.
 *
 * Tap the sides to turn (a mouse: the edges), the middle for the bars (nothing but the page shows without them); swipe, arrow keys, Page
 * Up/Down, space and the wheel turn too. Pinch for larger or smaller text; a comic's page zooms where you pinch or tap twice. Selected text can be highlighted, or go into a note. A Pencil draws about a
 * passage (in its box), or on the pages of a comic or a laid-out book (bookInk.tsx). Without a finger or a mouse, S selects
 * words with the arrow keys or a D-pad (pickWords.ts). The ⌘K commands below are also what a controller can use.
 */
export function BookReader({ noteId, doc, attachmentId, name, secondary, readOnly, onTogglePanels, fullScreen, onClose }: { noteId: string; doc: Y.Doc; attachmentId: string; name: string; secondary?: boolean; readOnly?: boolean; onTogglePanels?: () => void; fullScreen?: boolean; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const viewRef = useRef<View | null>(null)
  const l = useStore(look, (s) => s)
  const [status, setStatus] = useState<'loading' | 'ready' | { error: string }>('loading')
  const [attempt, setAttempt] = useState(0)
  /** how much of the book has been downloaded (0–1), while it is */
  const [got, setGot] = useState<number | null>(null)
  /** opening it at the saved place failed: the next try goes by how far that was */
  const badPlace = useRef(false)
  const [book, setBook] = useState<{ title: string; author: string; toc: TocItem[]; fixed: boolean; rtl: boolean; comic: boolean; key: string; words: boolean; lang: string } | null>(null)
  const [place, setPlace] = useState<Place | null>(null)
  const [bars, setBars] = useState(true)
  const [panel, setPanel] = useState<PanelTab | null>(null)
  const [looks, setLooks] = useState(false)
  /** ask, flash cards, read aloud */
  const [study, setStudy] = useState(false)
  const [offer, setOffer] = useState<ReadingPlace | null>(null)
  /** `from`: the device whose place it went to by itself */
  const [back, setBack] = useState<{ cfi: string; fraction: number; turns: number; from?: string } | null>(null)
  const [edge, setEdge] = useState({ top: false, bottom: false })
  const [marks, setMarks] = useState<Bookmark[]>([])
  const [highlights, setHighlights] = useState<Highlight[]>([])
  /** selected words, or the highlight that was tapped (`id`): what can be done with it shows */
  const [picked, setPicked] = useState<Picked | null>(null)
  const pickedRef = useRef(picked)
  pickedRef.current = picked
  /** selecting with the keys or a controller: the word it's on. 'move': going to where it starts; 'extend': every step selects more */
  const cursor = useRef<WordCursor | null>(null)
  const [choosing, setChoosing] = useState<'move' | 'extend' | null>(null)
  const chooser = useRef<{ start: () => void; stop: (keep?: boolean) => void; key: (e: KeyboardEvent) => boolean }>({ start: () => undefined, stop: () => undefined, key: () => false })
  // --- ink (bookInk.tsx) ------------------------------------------------------------
  const inkUndo = useInkHistory(doc)
  const activeInk = useInkUi((s) => s.activeDrawing)
  /** fixed pages: the ones laid out, and whether they're being drawn on */
  const [inkPages, setInkPages] = useState<number[]>([])
  const [inking, setInking] = useState(false)
  /** the Pencil is writing, or just was: what touches the screen now is the hand holding it */
  const pen = useRef({ down: false, at: 0 })
  const palm = useCallback(() => pen.current.down || Date.now() - pen.current.at < 800, [])
  const onPen = (e: React.PointerEvent) => {
    if (e.pointerType !== 'pen') return
    pen.current = { down: e.type === 'pointerdown' || (e.type === 'pointermove' && pen.current.down), at: e.type === 'pointermove' && !pen.current.down ? pen.current.at : Date.now() }
  }
  /** draw on this page (the Pencil touched it, or the pen button) */
  const drawOnPage = useRef<(page?: number) => void>(() => undefined)
  /** a click still to come from the touch that started the drawing */
  const skipClick = useRef(false)

  /** when a page was last turned here, or another place gone to */
  const turnedAt = useRef(0)
  /** the next place shown was gone to, not turned to */
  const jumped = useRef(false)
  /** tells a page shown to what offers a quiz after a chapter (below) */
  const seen = useRef<(s: Seen, byVoice: boolean) => void>(() => undefined)
  /** in the middle of something: the page isn't turned to where another device is (below) */
  const busy = useRef<() => boolean>(() => false)
  /** drawn over the pages (below) */
  const drawHighlights = useRef<() => void>(() => undefined)

  // --- the look -----------------------------------------------------------------
  const applyLook = useCallback(() => {
    const view = viewRef.current
    const r = view?.renderer
    if (!r || !root.current) return
    const s = look.get()
    const m = MARGINS[s.margin]
    const set = (k: string, v: string) => r.getAttribute(k) !== v && r.setAttribute(k, v)
    if (!view.isFixedLayout) {
      set('margin', '24px')
      set('gap', m.gap)
      set('gap-small', m.small)
      set('max-inline-size-portrait', m.upright)
      set('max-column-count', s.columns === 'one' ? '1' : '2')
      set('max-inline-size', m.width)
      set('flow', s.flow === 'scroll' ? 'scrolled' : 'paginated')
    } else {
      set('fit', s.fit)
      r.setLayout?.({ pages: s.pages, rtl: view.book.dir === 'rtl' })
    }
    r.toggleAttribute('animated', s.turn !== 'none' && !calm())
    const css = getComputedStyle(root.current)
    const v = (k: string) => css.getPropertyValue(k).trim()
    const dark = s.page === 'dark' || (s.page === 'auto' && document.documentElement.dataset.theme === 'dark')
    r.setStyles?.(chapterCss(s, { page: v('--page'), text: v('--page-text'), link: v('--page-link'), dark, own: !dark && s.page !== 'sepia' }))
    drawHighlights.current()
  }, [])
  useEffect(applyLook, [l, applyLook])
  // the app's own theme changed (light / dark, a background colour of your own)
  useEffect(() => {
    const o = new MutationObserver(applyLook)
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette', 'style'] })
    return () => o.disconnect()
  }, [applyLook])

  // --- moving about ---------------------------------------------------------------
  const turning = useRef(false)
  /** the next (1) or previous (-1) page */
  const turn = useCallback(async (d: 1 | -1) => {
    const view = viewRef.current
    const r = view?.renderer
    if (!view || !r || turning.current) return
    setBars(false)
    setLooks(false)
    setStudy(false)
    const s = look.get()
    const go = () => (d === 1 ? view.next() : view.prev())
    if (s.flow === 'scroll' && !view.isFixedLayout) {
      // a little of the last screen stays in sight
      const screen = (r.end ?? 0) - (r.start ?? 0)
      return d === 1 ? r.next(screen * 0.9) : r.prev(screen * 0.9)
    }
    const paper = sheet.current
    if (s.turn !== 'flip' || calm() || !paper?.animate || (d === 1 ? r.atEnd : r.atStart)) return go()
    // the page flip: a sheet of paper lifts off the page (or comes back down over it)
    turning.current = true
    r.removeAttribute('animated')
    const left = (d === 1) !== (view.book.dir === 'rtl')
    paper.style.transformOrigin = view.book.dir === 'rtl' ? 'right center' : 'left center'
    const up = `perspective(1800px) rotateY(${view.book.dir === 'rtl' ? 100 : -100}deg)`
    const flat = 'perspective(1800px) rotateY(0deg)'
    paper.classList.toggle('from-left', !left)
    paper.hidden = false
    try {
      const run = (frames: Keyframe[], duration: number) => paper.animate(frames, { duration, easing: 'cubic-bezier(.4,.1,.4,1)', fill: 'forwards' }).finished
      if (d === 1) {
        await run([{ opacity: 0, transform: flat }, { opacity: 1, transform: flat }], 90)
        await go()
        await run([{ opacity: 1, transform: flat }, { opacity: 1, transform: up }], 420)
      } else {
        await run([{ opacity: 1, transform: up }, { opacity: 1, transform: flat }], 380)
        await go()
        await run([{ opacity: 1, transform: flat }, { opacity: 0, transform: flat }], 120)
      }
    } catch {
      /* closed meanwhile */
    } finally {
      paper.getAnimations().forEach((a) => a.cancel())
      paper.hidden = true
      turning.current = false
      if (look.get().turn !== 'none') r.setAttribute('animated', '')
    }
  }, [])
  /** down (1) or up (-1) a page that's larger than the screen, by this much of it; at its end, the next one */
  const onward = useCallback(
    async (d: 1 | -1, part = 0.85) => {
      const r = viewRef.current?.renderer
      if (r?.room?.(d === 1 ? 'down' : 'up')) return r.scrollBy({ top: d * r.clientHeight * part, behavior: calm() ? 'auto' : 'smooth' })
      const page = viewRef.current?.lastLocation?.cfi
      await turn(d)
      // (going up, on from the end of the page before)
      if (d === -1 && r?.room && viewRef.current?.lastLocation?.cfi !== page) r.scrollBy({ top: r.room('down'), behavior: 'instant' })
    },
    [turn],
  )
  /** towards the left or right edge of the screen (books in Arabic, Hebrew or manga turn the other way) */
  const side = useCallback((to: 'left' | 'right') => turn((to === 'right') === (viewRef.current?.book.dir !== 'rtl') ? 1 : -1), [turn])

  /** remember where a jump started, for the way back */
  const leaving = useCallback(() => {
    turnedAt.current = Date.now()
    jumped.current = true
    const at = viewRef.current?.lastLocation
    if (at?.cfi) setBack({ cfi: at.cfi, fraction: at.fraction ?? 0, turns: 0 })
  }, [])
  const jump = useCallback(
    (to: string | { fraction: number }, keepPanel = false) => {
      leaving()
      if (!keepPanel) setPanel(null)
      const view = viewRef.current
      return typeof to === 'string' ? view?.goTo(to) : view?.goToFraction(to.fraction)
    },
    [leaving],
  )
  const openPanel = (tab: PanelTab) => {
    setLooks(false)
    setStudy(false)
    setPanel((p) => (p === tab ? null : tab))
  }

  /** larger or smaller: the text, or the whole page of a comic or a laid-out book */
  const resize = useCallback((by: 1 | -1) => {
    const view = viewRef.current
    const r = view?.renderer
    if (!view?.isFixedLayout || !r) return resizeText(by)
    const box = r.getBoundingClientRect()
    const [now, fits] = [r.scale ?? 1, r.fitScale ?? 1]
    r.zoomTo?.(Math.max(fits, by === 1 ? Math.min(now * 1.25, fits * ZOOM_MAX) : now / 1.25), box.left + box.width / 2, box.top + box.height / 2)
  }, [])

  // --- pinching: larger or smaller text, as it goes -------------------------------------
  const [pinched, setPinched] = useState(false)
  const pinch = useRef<{ from: number; scale: number; by: number; raw: number; at: number; timer?: ReturnType<typeof setTimeout>; end?: ReturnType<typeof setTimeout> } | null>(null)
  /** `by`: how far apart the fingers are now, against where they started (1: the same) */
  const pinchTo = useCallback(
    (by: number, x?: number, y?: number) => {
      const view = viewRef.current
      if (!view || !Number.isFinite(by) || by <= 0) return
      const p = (pinch.current ??= { from: look.get().size, scale: view.renderer.scale ?? 1, by: 1, raw: 1, at: 0 })
      p.raw = by
      if (view.isFixedLayout) {
        // a comic, or a laid-out book: the page itself, about where the fingers are
        const r = view.renderer
        const box = r.getBoundingClientRect()
        const fits = r.fitScale ?? 1
        r.zoomAt?.(Math.min(fits * ZOOM_MAX, Math.max(fits, p.scale * by)), x ?? box.left + box.width / 2, y ?? box.top + box.height / 2, { passing: true })
        return
      }
      p.by = by
      setPinched(true)
      // (each step lays the chapter out again: not more often than a phone can keep up with)
      const apply = () => {
        p.timer = undefined
        p.at = Date.now()
        const size = sizeNear(p.from * p.by)
        if (size !== look.get().size) setLook({ size })
      }
      p.timer ??= setTimeout(apply, Math.max(0, 120 - (Date.now() - p.at)))
    },
    [],
  )
  const pinchEnd = useCallback(() => {
    const p = pinch.current
    if (!p) return
    pinch.current = null
    clearTimeout(p.timer)
    clearTimeout(p.end)
    setPinched(false)
    const view = viewRef.current
    if (!view?.isFixedLayout) {
      const size = sizeNear(p.from * p.by)
      if (size !== look.get().size) setLook({ size })
    } else if ((view.renderer.scale ?? 1) <= (view.renderer.fitScale ?? 1) * 1.05) view.renderer.removeAttribute('zoom')
  }, [])
  /** two fingers on a screen, or a trackpad (Safari: gesture events; elsewhere: the wheel with Ctrl) */
  const listenPinch = useCallback(
    (on: Document | HTMLElement) => {
      let start = 0
      let ended = 0
      /** between the fingers: in the window, and on the screen (a page moves under them as it grows) */
      let mid = { x: 0, y: 0, sx: 0, sy: 0 }
      /** a place in the window, of one in a page's own frame */
      const inWindow = (x: number, y: number) => {
        const frame = 'defaultView' in on ? (on.defaultView?.frameElement as HTMLElement | null) : null
        if (!frame) return { x, y }
        const box = frame.getBoundingClientRect()
        const by = box.width / (frame.offsetWidth || box.width)
        return { x: box.left + x * by, y: box.top + y * by }
      }
      const between = (e: TouchEvent, k: 'clientX' | 'clientY' | 'screenX' | 'screenY') => (e.touches[0][k] + e.touches[1][k]) / 2
      const apart = (e: TouchEvent) => Math.hypot(e.touches[0].screenX - e.touches[1].screenX, e.touches[0].screenY - e.touches[1].screenY)
      const listen = (type: string, f: (e: never) => void) => on.addEventListener(type, f as EventListener, { passive: false })
      listen('touchstart', (e: TouchEvent) => {
        if (e.touches.length !== 2 || palm()) return
        if (e.cancelable) e.preventDefault()
        start = apart(e)
        mid = { ...inWindow(between(e, 'clientX'), between(e, 'clientY')), sx: between(e, 'screenX'), sy: between(e, 'screenY') }
      })
      listen('touchmove', (e: TouchEvent) => {
        if (!start || e.touches.length !== 2) return
        if (e.cancelable) e.preventDefault()
        const [sx, sy] = [between(e, 'screenX'), between(e, 'screenY')]
        const r = viewRef.current?.renderer
        // (over ink, PageInk moves the page)
        if ('defaultView' in on && viewRef.current?.isFixedLayout) r?.scrollBy({ left: mid.sx - sx, top: mid.sy - sy, behavior: 'instant' })
        mid = { x: mid.x + sx - mid.sx, y: mid.y + sy - mid.sy, sx, sy }
        pinchTo(apart(e) / start, mid.x, mid.y)
      })
      const up = (e: TouchEvent) => {
        if (!start || e.touches.length > 1) return
        start = 0
        ended = Date.now()
        pinchEnd()
      }
      listen('touchend', up)
      listen('touchcancel', up)
      // (iPhone and iPad send these for two fingers on the screen as well: those are dealt with above)
      const touch = () => start > 0 || Date.now() - ended < 500
      listen('gesturestart', (e: Event) => e.preventDefault())
      listen('gesturechange', (e: Event & { scale: number; clientX: number; clientY: number }) => {
        e.preventDefault()
        const at = inWindow(e.clientX, e.clientY)
        if (!touch()) pinchTo(e.scale, at.x, at.y)
      })
      listen('gestureend', (e: Event) => {
        e.preventDefault()
        if (!touch()) pinchEnd()
      })
      listen('wheel', (e: WheelEvent) => {
        if (!e.ctrlKey) return
        e.preventDefault()
        // (a mouse wheel's notch counts as one step)
        const at = inWindow(e.clientX, e.clientY)
        pinchTo((pinch.current?.raw ?? 1) * Math.exp(-Math.max(-10, Math.min(10, e.deltaY)) / 100), at.x, at.y)
        const p = pinch.current
        if (!p) return
        clearTimeout(p.end)
        p.end = setTimeout(pinchEnd, 350)
      })
    },
    [pinchTo, pinchEnd, palm],
  )

  // --- keys, taps, the wheel --------------------------------------------------------
  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined)
  onKey.current = (e) => {
    const mod = e.metaKey || e.ctrlKey
    if (mod && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      e.stopImmediatePropagation()
      setPanel('search')
      return
    }
    if (mod && !e.altKey && drawing && /^[zy]$/i.test(e.key)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.shiftKey || e.key.toLowerCase() === 'y') inkUndo?.redo()
      else inkUndo?.undo()
      return
    }
    if (mod || e.altKey) return
    if (cursor.current && chooser.current.key(e)) return e.preventDefault()
    const act: Record<string, () => unknown> = {
      ArrowRight: () => side('right'),
      ArrowLeft: () => side('left'),
      ArrowDown: () => (look.get().flow === 'scroll' && !viewRef.current?.isFixedLayout ? viewRef.current?.renderer.next(90) : onward(1, 0.3)),
      ArrowUp: () => (look.get().flow === 'scroll' && !viewRef.current?.isFixedLayout ? viewRef.current?.renderer.prev(90) : onward(-1, 0.3)),
      PageDown: () => onward(1),
      PageUp: () => onward(-1),
      ' ': () => onward(e.shiftKey ? -1 : 1),
      '+': () => resize(1),
      '=': () => resize(1),
      '-': () => resize(-1),
      s: () => chooser.current.start(),
      h: () => pickedRef.current && !pickedRef.current.id && commandRef.current.highlight(),
      Escape: () => (drawing ? stopDrawing() : pickedRef.current ? letGo() : looks ? setLooks(false) : study ? setStudy(false) : panel ? setPanel(null) : setBars((b) => !b)),
    }
    const f = act[e.key]
    if (!f) return
    // (Shift and an arrow: more or less text selected)
    if (e.shiftKey && e.key.startsWith('Arrow') && pickedRef.current && !pickedRef.current.id) return
    e.preventDefault()
    void f()
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const at = document.activeElement as HTMLElement | null
      const here = Boolean(at && root.current?.contains(at))
      // nothing has the focus, with two notes side by side: the one last used
      const used = noteInUse()?.closest('.editor')
      const mine = used ? used.contains(root.current) : !secondary
      // the open note's reader also listens when nothing has the focus; typing in the note beside it stays typing
      // – but Page Up and Page Down turn the page wherever you are, unless something there needs them
      if (!here && (at && at !== document.body ? secondary || !(/^Page(Up|Down)$/.test(e.key) && !pageKeyTaken()) : !mine)) return
      const t = e.target as HTMLElement
      const typing = t.closest?.('input, textarea, select, [contenteditable="true"]')
      const find = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f'
      if (typing && e.key !== 'Escape' && !find) return
      // a focused button keeps space and its own keys
      if (e.key === ' ' && t.closest?.('button')) return
      // the arrows go along the buttons for the selected words
      const box = t.closest?.('.book-act')
      if (box && /^Arrow(Left|Right)$/.test(e.key) && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const all = [...box.querySelectorAll<HTMLElement>('button:not(:disabled)')]
        e.preventDefault()
        return all[(all.indexOf(t.closest('button')!) + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length]?.focus()
      }
      onKey.current(e)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [secondary])

  /** nothing selected any more, and no highlight open */
  const letGo = useCallback(() => {
    for (const c of viewRef.current?.renderer.getContents() ?? []) c.doc?.getSelection()?.removeAllRanges()
    pickedRef.current = null
    setPicked(null)
  }, [])
  const pointer = useRef('mouse')
  /** a tap on a fixed page that may be the first of two */
  const oneTap = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null)
  const tapAt = useCallback(
    (x: number, y: number) => {
      // (its own tap isn't the hand holding it)
      if (pointer.current !== 'pen' && palm()) return
      if (cursor.current) return chooser.current.stop()
      // (the first tap only puts away what was selected)
      if (pickedRef.current) return letGo()
      const box = host.current?.getBoundingClientRect()
      if (!box) return
      const at = (x - box.left) / box.width
      // a mouse also selects text by clicking in it: only the edges turn
      const zone = pointer.current === 'mouse' ? 0.1 : 0.28
      const view = viewRef.current
      const tapped = () => {
        // (zoomed in on a part of a page, a tap beside it isn't for another page)
        if ((look.get().flow === 'pages' || view?.isFixedLayout) && !closeUp.current()) {
          if (at < zone) return void side('left')
          if (at > 1 - zone) return void side('right')
        }
        setLooks(false)
        setStudy(false)
        setBars((b) => !b)
      }
      if (!view?.isFixedLayout) return tapped()
      // fixed pages: two taps zoom in on that spot, or out again. At the very edges a tap turns at once
      const first = oneTap.current
      if (first) {
        clearTimeout(first.timer)
        oneTap.current = null
        if (Math.hypot(x - first.x, y - first.y) < 40) {
          const r = view.renderer
          const fits = r.fitScale ?? 1
          return r.zoomTo?.((r.scale ?? 1) > fits * 1.05 ? fits : fits * ZOOM_TAP, x, y, { passing: true, ms: calm() ? 0 : 220 })
        }
      }
      if ((at < 0.12 || at > 0.88) && !closeUp.current()) return tapped()
      const timer = setTimeout(() => {
        oneTap.current = null
        if (viewRef.current === view) tapped()
      }, 260)
      oneTap.current = { x, y, timer }
    },
    [side, letGo, palm],
  )
  /** a fixed page is zoomed in on */
  const closeUp = useRef(() => {
    const r = viewRef.current?.renderer
    return Boolean(r?.hasAttribute('zoom')) && (r?.scale ?? 1) > (r?.fitScale ?? 1) * 1.05
  })
  /** when the box for the selected words was last touched: a phone may let go of them then */
  const actTouched = useRef(0)
  /** in the lower part of the reader: the box goes to the top, out of the way */
  const low = useCallback((range: Range) => {
    const frame = range.startContainer.ownerDocument?.defaultView?.frameElement as HTMLElement | null
    const box = root.current?.getBoundingClientRect()
    if (!frame || !box) return false
    const f = frame.getBoundingClientRect()
    return f.top + range.getBoundingClientRect().bottom * (f.height / (frame.offsetHeight || f.height)) > box.top + box.height * 0.6
  }, [])
  /** the highlight these words are in (give or take a space or a full stop): choosing them is about it. Words that go on past it are new ones */
  const markOver = useCallback((index: number, range: Range): Highlight | undefined => {
    const d = range.startContainer.ownerDocument
    const all = range.toString().trim().length
    if (!d || !all) return
    let best: { h: Highlight; n: number } | undefined
    for (const h of highlightsRef.current) {
      try {
        const at = viewRef.current?.resolveNavigation(h.cfi)
        const r = at?.index === index ? at.anchor?.(d) : null
        const n = r ? sharedText(range, r) : 0
        if (n > 0 && n >= all - 2 && n > (best?.n ?? 0)) best = { h, n }
      } catch {
        /* its place isn't in this copy of the book */
      }
    }
    return best?.h
  }, [])
  /** these words are selected: what can be done with them shows */
  const pick = useCallback(
    (index: number, range: Range) => {
      const view = viewRef.current
      const text = passageText(range)
      if (!view || !text) return
      setLooks(false)
      setPicked({ id: markOver(index, range)?.id, cfi: view.getCFI(index, range), range, text, chapter: view.getProgressOf(index, range).tocItem?.label?.trim() ?? '', top: low(range) })
    },
    [low, markOver],
  )
  /** what's selected in a chapter, and taps on its highlights. Returns whether a click was one of those. */
  const listenPicks = useCallback(
    (d: Document, index: number) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      let selecting = false
      let wasOpen = false
      let wasChoosing = false
      const see = () => {
        const s = d.getSelection()
        // (going from word to word with the keys: once it's done)
        if (!viewRef.current || selecting || cursor.current || !d.defaultView) return
        if (!s?.rangeCount || s.isCollapsed) {
          if (Date.now() - actTouched.current > 900) setPicked((p) => (p && !p.id ? null : p))
          return
        }
        pick(index, s.getRangeAt(0).cloneRange())
      }
      const soon = (ms: number) => {
        clearTimeout(timer)
        timer = setTimeout(see, ms)
      }
      d.addEventListener('selectionchange', () => soon(200))
      d.addEventListener('pointerdown', (ev) => {
        // (a touch ends selecting with the keys, and does nothing else)
        wasChoosing = Boolean(cursor.current)
        chooser.current.stop()
        wasOpen = Boolean(pickedRef.current)
        selecting = ev.pointerType === 'mouse'
      })
      for (const end of ['pointerup', 'pointercancel']) d.addEventListener(end, () => ((selecting = false), soon(60)))
      return (ev: MouseEvent): boolean => {
        if (wasChoosing) return true
        const [cfi, range] = viewRef.current?.renderer.getContents().find((c) => c.doc === d)?.overlayer?.hitTest(ev, (k) => !highlightsRef.current.some((x) => x.cfi === k)) ?? []
        const h = cfi && highlightsRef.current.find((x) => x.cfi === cfi)
        if (h && range) {
          setLooks(false)
          setPicked({ id: h.id, cfi: h.cfi, range, text: passageText(range) || h.text, chapter: h.label, top: low(range) })
          return true
        }
        if (wasOpen) letGo()
        return wasOpen
      }
    },
    [letGo, low, pick],
  )
  const wheel = useRef(0)
  const scrolledAt = useRef(0)
  const onWheel = useCallback(
    (e: WheelEvent) => {
      if (look.get().flow === 'scroll' && !viewRef.current?.isFixedLayout) return
      if (e.ctrlKey) return
      const r = viewRef.current?.renderer
      const now = Date.now()
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY)
      // a page larger than the screen scrolls first; at its end, the next push of the wheel turns
      if (r?.room?.(sideways ? (e.deltaX > 0 ? 'right' : 'left') : e.deltaY > 0 ? 'down' : 'up')) return void (scrolledAt.current = now)
      if (now - scrolledAt.current < 200) return void (scrolledAt.current = now)
      const by = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      if (Math.abs(by) < 12 || Date.now() - wheel.current < 380) return
      wheel.current = Date.now()
      void (sideways && r?.room ? side(by > 0 ? 'right' : 'left') : sideways ? turn(by > 0 ? 1 : -1) : onward(by > 0 ? 1 : -1))
    },
    [turn, side, onward],
  )

  useEffect(() => {
    if (host.current) listenPinch(host.current)
  }, [listenPinch])

  // The screen's left edge belongs to the swipe back to your notes (appSwipe.ts). The chapter's frame
  // would keep that touch for turning the page, so a strip over it takes it there. On a phone the right
  // edge has one too: the next tab, or the chat or workspace (placeSwipe.ts).
  const [atEdge, setAtEdge] = useState(false)
  useEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // (not while a finger is on it: the swipe moves the book along, and a strip taken away would take the swipe with it)
    let held = false
    const look = () => !held && setAtEdge(Boolean(el.closest('.app.narrow')) || el.getBoundingClientRect().left < 28)
    const touch = (e: TouchEvent) => {
      held = e.type === 'touchstart' ? held || Boolean((e.target as Element).closest?.('.book-edge')) : held && e.touches.length > 0
      look()
    }
    const types = ['touchstart', 'touchend', 'touchcancel'] as const
    for (const t of types) el.addEventListener(t, touch, { passive: true })
    const o = new ResizeObserver(look)
    o.observe(el)
    return () => {
      o.disconnect()
      for (const t of types) el.removeEventListener(t, touch)
    }
  }, [])

  // (up and down on it still scrolls the text)
  const edgeStrip = useCallback((el: HTMLDivElement | null) => {
    let from: { x: number; y: number } | null = null
    let last: number | null = null
    el?.addEventListener('touchstart', (e) => {
      from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
      last = null
    }, { passive: true })
    el?.addEventListener('touchmove', (e) => {
      const t = e.touches[0]
      if (!from || e.touches.length !== 1) return
      if (last === null) {
        const [dx, dy] = [Math.abs(t.clientX - from.x), Math.abs(t.clientY - from.y)]
        if (dx >= 10 && dx > dy) from = null
        else if (dy > 10) last = from.y
      }
      if (last === null) return
      viewRef.current?.renderer.drag?.(last - t.clientY)
      last = t.clientY
    }, { passive: true })
  }, [])

  // --- the book -----------------------------------------------------------------------
  useEffect(() => {
    let live = true
    let view: View | null = null
    let opened: Book | null = null
    let stopPlaces = () => {}
    let timer: ReturnType<typeof setTimeout> | null = null
    let key = ''
    const device = deviceId()
    const clock = new PageClock((start, end, aloud, distance) => {
      if (key) recordTime(workspaceDoc, noteId, attachmentId, device, start, end, aloud, distance)
    })
    pageClock.current = clock
    let waiting: { cfi: string; fraction: number; at: number } | null = null
    /** as far as this device knows: a place kept elsewhere later than this is news */
    let knownAt = 0
    /** the latest place of another device that was dealt with */
    let heardAt = 0
    /** going to another device's place: that isn't reading here */
    let following = false
    let going = false
    turnedAt.current = 0
    const save = () => {
      if (timer) clearTimeout(timer)
      timer = null
      if (waiting) void savePlace(noteId, key, { ...waiting, statsFile: attachmentId }, waiting.at)
      waiting = null
    }
    const onHide = () => {
      clock.reset()
      if (document.hidden) save()
    }
    setStatus('loading')
    setGot(null)
    setPicked(null)
    cursor.current = null
    setChoosing(null)
    setPlace(null)
    setOffer(null)
    setBack(null)
    setInkPages([])
    setInking(false)

    // Never a spinner for good: when nothing has happened for a while, say so and offer another try.
    // (Only seconds with the app on the screen count. If it opens after all, it shows.)
    let quiet = 0
    let opening = true
    let placing = false
    const watch = setInterval(() => {
      if (!opening || document.visibilityState === 'hidden' || ++quiet < SLOW_S) return
      quiet = 0
      if (placing) badPlace.current = true
      // (the device's storage may be what doesn't answer: the next try asks it afresh)
      reopenMetaDb()
      if (live) setStatus((s) => (s === 'loading' ? { error: 'The book is taking too long to open.' } : s))
    }, 1000)
    const settled = () => {
      opening = false
      clearInterval(watch)
    }

    const start = async () => {
      const arrived = placesArrived().catch(() => undefined)
      // (kept on this device, so the book is there offline too)
      const blob = await keptBlob(attachmentId, (part) => {
        quiet = 0
        if (live) setGot(part)
      })
      quiet = 0
      if (live) setGot(null)
      if (!blob) throw new Error('This book hasn’t been downloaded to this device yet. Connect to your server and try again.')
      key = await bookKey(blob)
      opened = await openBookFile(blob, name)
      if (!live || !host.current) return opened.destroy?.()
      view = document.createElement('foliate-view') as View
      host.current.replaceChildren(view)
      view.addEventListener('create-overlay', () => drawHighlights.current())
      view.addEventListener('draw-annotation', (e) => {
        const { draw, annotation } = (e as CustomEvent<{ draw: (f: typeof drawMark, o: MarkLook) => void; annotation: { value: string; look: MarkLook } }>).detail
        draw(drawMark, annotation.look)
      })
      await view.open(opened)
      if (!live) return
      viewRef.current = view
      view.renderer.ignoreTouch = palm
      // (a comic doesn't say which way it's read, or seldom)
      const comic = view.isFixedLayout && /\.cbz$/i.test(asBookFile(new File([], name, { type: blob.type })).name)
      if (comic) opened.dir = readsRightToLeft(doc, key) ?? opened.dir === 'rtl' ? 'rtl' : 'ltr'
      setBook({ title: plain(opened.metadata?.title) || name, author: plain(opened.metadata?.author), toc: opened.toc ?? [], fixed: view.isFixedLayout, rtl: opened.dir === 'rtl', comic, key, words: hasText(opened), lang: plain(Array.isArray(opened.metadata?.language) ? opened.metadata.language[0] : opened.metadata?.language) })
      applyLook()
      // (for the Books page: a book from before it, or just put in this note)
      const read = opened
      void recordBook(noteId, attachmentId, async () => ({ key, info: await infoOf(read, name) })).catch(() => undefined)

      view.addEventListener('load', (e) => {
        const { doc: d, index } = (e as CustomEvent<{ doc: Document; index: number }>).detail
        const clicked = listenPicks(d, index)
        // (what a screen reader calls the frame it's in)
        d.defaultView?.frameElement?.setAttribute('aria-label', plain(opened?.metadata?.title) || name)
        d.addEventListener('pointerdown', (ev) => {
          pointer.current = ev.pointerType
          // the Pencil on a page that's only a picture starts drawing (this touch only opens it)
          skipClick.current = ev.pointerType === 'pen' && !readOnlyRef.current && Boolean(view?.isFixedLayout) && !d.body?.textContent?.trim()
          if (skipClick.current) drawOnPage.current(index)
          setNoteInUse(root.current?.closest('.editor')?.querySelector<HTMLElement>(':scope > .editor-scroll') ?? null)
        })
        d.addEventListener('click', (ev) => {
          // (no selection at all: a page that is only a picture)
          if (skipClick.current) return void (skipClick.current = false)
          if (ev.defaultPrevented || (pointer.current !== 'pen' && palm()) || d.getSelection()?.isCollapsed === false || clicked(ev)) return
          const frame = d.defaultView?.frameElement as HTMLElement | null
          const box = frame?.getBoundingClientRect()
          if (!box) return
          const by = box.width / (frame!.offsetWidth || box.width)
          tapAt(box.left + ev.clientX * by, box.top + ev.clientY * by)
        })
        d.addEventListener('wheel', onWheel, { passive: true })
        listenPinch(d)
        d.addEventListener('keydown', (ev) => {
          onKey.current(ev)
          // the app's own shortcuts (⌘K…) don't come out of the frame by themselves
          if (ev.defaultPrevented || !(ev.metaKey || ev.ctrlKey) || /^[acxv]$/i.test(ev.key)) return
          const { key: k, code, metaKey, ctrlKey, shiftKey, altKey } = ev
          if (!window.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, metaKey, ctrlKey, shiftKey, altKey, cancelable: true, bubbles: true }))) ev.preventDefault()
        })
      })
      view.addEventListener('link', leaving)
      view.addEventListener('external-link', (e) => {
        e.preventDefault()
        const to = (e as CustomEvent<{ href_: string }>).detail.href_
        if (/^(https?|mailto):/i.test(to)) window.open(to, '_blank', 'noopener')
      })

      let started = false
      const edges = () => {
        const r = view?.renderer
        if (look.get().flow !== 'scroll' || !r || view?.isFixedLayout) return setEdge((x) => (x.top || x.bottom ? { top: false, bottom: false } : x))
        const top = (r.start ?? 0) <= 4
        const bottom = (r.viewSize ?? 0) - (r.end ?? 0) <= 4
        setEdge((x) => (x.top === top && x.bottom === bottom ? x : { top, bottom }))
      }
      view.renderer.addEventListener('scroll', edges)
      view.renderer.addEventListener('relocate', (e) => {
        const at = view?.lastLocation
        if (!live || !at) return
        setPlace({ ...at })
        const pages = view?.renderer.laidOut ?? []
        setInkPages((was) => (samePages(was, pages) ? was : pages))
        edges()
        // laid out again (another size): the same place
        const { reason } = (e as CustomEvent<{ reason?: string }>).detail
        // (turned by hand meanwhile: that is)
        if (reason === 'page' || reason === 'snap') following = false
        const turn = reason === 'page' || reason === 'snap'
        clock.move(at.fraction, started && turn && !document.hidden && !following && !followed.current && !jumped.current)
        if (view?.isFixedLayout) jumped.current = false
        // (on the way to the next file an empty page shows, whose chapter isn't known)
        if (view && !view.isFixedLayout && reason !== 'anchor' && reason !== 'selection' && !at.range?.collapsed) {
          const [loc, r] = [at.location, view.renderer]
          const more = view.book.sections.some((s, i) => i > (at.section?.current ?? 0) && s.linear !== 'no')
          const end = !more && (look.get().flow === 'scroll' ? (r.viewSize ?? 0) - (r.end ?? 0) <= 4 : Boolean(r.atEnd))
          if (loc) seen.current({ toc: at.tocItem?.id, from: loc.current, to: loc.next, end, how: !started || following ? 'opened' : jumped.current ? 'jumped' : 'turned' }, followed.current)
          jumped.current = false
        }
        if (!started || following || reason === 'anchor' || reason === 'selection') return
        // turned to another place by hand while it's read aloud: on from there
        if (!followed.current && (reason === 'page' || reason === 'snap' || reason === 'navigation')) aloudFromHere.current()
        // (the bars lie over a page that has no margin)
        if (reason === 'snap' && view?.isFixedLayout) setBars(false)
        if (reason === 'page' || reason === 'snap') view?.clearSearch()
        // (text that scrolls gives no reason, or 'scroll'; and the voice turns pages too)
        if (reason === 'page' || reason === 'snap' || followed.current || (!view?.isFixedLayout && (!reason || reason === 'scroll'))) setBack((b) => (!b || b.turns >= 6 ? null : { ...b, turns: b.turns + 1 }))
        turnedAt.current = Date.now()
        // (later than any place known, also when another device's clock is ahead)
        knownAt = Math.max(turnedAt.current, knownAt + 1)
        setOffer(null)
        waiting = { cfi: at.cfi, fraction: at.fraction ?? 0, at: knownAt }
        timer ??= setTimeout(save, 2500)
      })

      // where you last were, on whichever device that was
      await arrived
      if (!live) return
      const places = await readPlaces(noteId, key)
      const from = places[0]
      const openedAt = (knownAt = from?.at ?? 0)
      heardAt = places.find((p) => !p.mine)?.at ?? 0
      quiet = 0
      placing = Boolean(from?.cfi) && !badPlace.current
      if (placing) await view.init({ lastLocation: from?.cfi }).catch((e: unknown) => console.warn('Couldn’t open the book at its saved place', e))
      else if (!from) await view.init({})
      placing = false
      if (!live) return
      if (!view.lastLocation) {
        await view
          .goToFraction(from?.fraction ?? 0)
          // (that chapter can't be shown: the start of the book, from where the others can be reached)
          .catch(() => view!.goToFraction(0))
          .catch((e: unknown) => {
            console.warn('Couldn’t show the book', e)
            throw new Error('This book’s pages couldn’t be shown.')
          })
      }
      if (!live) return
      settled()
      badPlace.current = false
      setStatus('ready')
      const mine = places.find((p) => p.mine)
      if (from && !from.mine && mine && !samePage(mine, view.lastLocation)) setBack({ cfi: mine.cfi, fraction: mine.fraction, turns: 0, from: from.on })
      // read on elsewhere, or a place that arrives late
      const news = async () => {
        const other = (await readPlaces(noteId, key)).find((p) => !p.mine)
        // (one at a time: the latest is gone to after this one)
        if (!live || !view || going || !other || other.at <= heardAt || other.at <= openedAt) return
        heardAt = other.at
        const later = other.at > knownAt
        knownAt = Math.max(knownAt, other.at)
        const was = view.lastLocation
        if (samePage(other, was)) return setOffer(null)
        // (nothing is taken from under you: then it's offered)
        if (!later || busy.current() || Date.now() - turnedAt.current < 60_000) return setOffer(other)
        following = going = true
        try {
          // (from KOReader there's sometimes only how far it was)
          await (other.cfi ? view.goTo(other.cfi) : view.goToFraction(other.fraction))
        } finally {
          following = going = false
        }
        void news()
        if (!live || !was || samePage(was, view.lastLocation)) return
        setOffer(null)
        // (as it's read on there: the way back stays the one to where you were here)
        setBack((b) => ({ ...(b?.from && b.turns === 0 ? b : { cfi: was.cfi, fraction: was.fraction ?? 0 }), turns: 0, from: other.on }))
      }
      void news()
      stopPlaces = onPlaces(() => void news())
      // (the first pages settle for a moment: that isn't reading)
      setTimeout(() => (started = true), 300)
    }
    start().catch((e: Error) => {
      settled()
      if (live) setStatus({ error: e.message || 'The book couldn’t be opened.' })
    })
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', save)
    return () => {
      live = false
      settled()
      save()
      clock.speech(false)
      pageClock.current = null
      stopPlaces()
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', save)
      pinchEnd()
      viewRef.current = null
      try {
        view?.close()
      } catch {
        /* closed before its first page */
      }
      view?.remove()
      opened?.destroy?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, attachmentId, attempt])

  const key = book?.key
  // --- which way a comic is read (kept with the book, so on every device) -----------------
  const comic = book?.comic
  const showRtl = useCallback(
    (rtl: boolean) => {
      const view = viewRef.current
      if (!view || (view.book.dir === 'rtl') === rtl) return
      view.book.dir = rtl ? 'rtl' : 'ltr'
      setBook((b) => b && { ...b, rtl })
      applyLook()
    },
    [applyLook],
  )
  const setRtl = (rtl: boolean) => {
    if (key && !readOnly) markBook(doc, key, { rtl })
    showRtl(rtl)
  }
  useEffect(() => {
    if (!key || !comic) return
    const map = doc.getMap(BOOKS_FIELD)
    const see = () => {
      const rtl = readsRightToLeft(doc, key)
      if (rtl !== null) showRtl(rtl)
    }
    map.observe(see)
    return () => map.unobserve(see)
  }, [doc, key, comic, showRtl])

  // --- bookmarks ----------------------------------------------------------------------
  useEffect(() => {
    if (!key) return
    const map = bookmarksOf(doc)
    const read = () => setMarks(listBookmarks(doc, key))
    read()
    map.observe(read)
    return () => map.unobserve(read)
  }, [doc, key])
  const here = place ? marks.filter((m) => onPage(m.cfi, place.cfi)) : []
  const toggleBookmark = () => {
    if (!place || !key) return
    const map = bookmarksOf(doc)
    if (here.length) return doc.transact(() => here.forEach((m) => map.delete(m.id)))
    map.set(newId(), {
      book: key,
      cfi: collapse(place.cfi),
      fraction: place.fraction ?? 0,
      label: place.tocItem?.label?.trim() ?? '',
      text: (place.range?.toString() ?? '').replace(/\s+/g, ' ').trim().slice(0, 140),
      at: Date.now(),
    })
  }

  // --- highlights ---------------------------------------------------------------------
  const highlightsRef = useRef(highlights)
  highlightsRef.current = highlights
  /** gone to by a link or from the list: outlined for a moment */
  const flash = useRef<string | null>(null)
  /** being read aloud: outlined */
  const spoken = useRef<string | null>(null)
  /** the word the keys are on: outlined */
  const onWord = useRef<string | null>(null)
  const drawn = useRef(new Set<string>())
  drawHighlights.current = () => {
    const view = viewRef.current
    if (!view || !root.current) return
    const css = getComputedStyle(root.current)
    const v = (k: string) => css.getPropertyValue(k).trim()
    const s = look.get()
    const dark = s.page === 'dark' || (s.page === 'auto' && document.documentElement.dataset.theme === 'dark')
    const all = new Map<string, MarkLook>()
    const plainLook = { dark, text: v('--page-text'), outline: null }
    for (const h of highlightsRef.current) all.set(h.cfi, { ...plainLook, color: v(`${dark ? '--mark' : '--book-ink'}-${h.color}`) || v(dark ? '--mark-yellow' : '--book-ink-yellow'), note: Boolean(h.note || h.drawingId) })
    const to = flash.current
    for (const at of [spoken.current, onWord.current, to]) if (at) all.set(at, { ...(all.get(at) ?? { ...plainLook, color: null, note: false }), outline: v('--page-link') })
    // (one whose place can't be found in this copy of the book is only in the list)
    const quiet = (p: Promise<unknown>) => void p.catch(() => undefined)
    for (const cfi of drawn.current) if (!all.has(cfi)) quiet(view.deleteAnnotation({ value: cfi }))
    drawn.current = new Set(all.keys())
    for (const [value, look] of all) quiet(view.addAnnotation({ value, look } as { value: string }))
  }
  useEffect(() => {
    if (!key) return
    const map = highlightsOf(doc)
    const read = () => {
      highlightsRef.current = listHighlights(doc, key)
      setHighlights(highlightsRef.current)
      // (taken away on another device while it was open here)
      setPicked((p) => (p?.id && !map.has(p.id) ? null : p))
      drawHighlights.current()
    }
    read()
    map.observe(read)
    return () => map.unobserve(read)
  }, [doc, key])
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(flashTimer.current), [])
  const goToPassage = async (cfi: string) => {
    await jump(cfi)
    flash.current = cfi
    drawHighlights.current()
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => {
      flash.current = null
      drawHighlights.current()
    }, 2500)
  }
  const open = picked?.id ? highlights.find((h) => h.id === picked.id) : undefined
  const change = (id: string, patch: Partial<Pick<Highlight, 'color' | 'note' | 'drawingId'>>) => {
    const map = highlightsOf(doc)
    const was = map.get(id)
    if (was) map.set(id, { ...was, ...patch })
  }
  /** highlight what's selected, in this colour or the last used (the same words again: only the colour, if one was chosen). Returns its id. */
  const highlight = (chosen?: MarkColor): string | null => {
    if (!picked || !key || readOnly) return null
    if (chosen) keepMarkColor(chosen)
    const same = picked.id ?? highlights.find((h) => h.cfi === picked.cfi)?.id
    if (same) {
      if (chosen) change(same, { color: chosen })
      return same
    }
    const color = chosen ?? lastMarkColor()
    const id = newId()
    highlightsOf(doc).set(id, { book: key, cfi: picked.cfi, fraction: place?.fraction ?? 0, label: picked.chapter, text: picked.text.slice(0, MARK_TEXT), color, note: '', at: Date.now() })
    return id
  }
  const unhighlight = (id: string) => {
    const putBack = removeHighlight(doc, id)
    if (!putBack) return
    letGo()
    showToast('Highlight removed', () => {
      if (!doc.isDestroyed) return putBack(doc)
      // (the note was closed meanwhile)
      const { handle, close } = sync.open(noteDocName(noteId))
      void handle.loaded
        .then(() => {
          if (handle.mode.kind === 'sealed' && !handle.sealed) showToast('This book’s folder is locked, so the highlight couldn’t be put back')
          else putBack(handle.doc)
        })
        .finally(close)
    })
  }

  // --- drawing --------------------------------------------------------------------------
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly
  const passageOpen = picked?.id ? passageInk(picked.id) : null
  /** the drawing tools belong to this book now */
  const drawing = inking || (passageOpen !== null && activeInk === passageOpen)
  const stopDrawing = () => inkUi.set({ activeDrawing: null, palette: null })
  /** a small drawing about the selected words, or the highlight that was tapped */
  const drawAbout = () => {
    const id = highlight()
    if (!picked || !id) return
    change(id, { drawingId: passageInk(id) })
    if (!picked.id) {
      letGo()
      setPicked({ ...picked, id })
    }
    setBars(false)
    hideKeyboardIfTyping()
    inkUi.set({ activeDrawing: passageInk(id), palette: null })
  }
  const pageHere = place?.section?.current
  /** the page shown when the drawing was last put on one */
  const inkedPage = useRef<number | undefined>(undefined)
  const inkHere = () => (pageHere !== undefined && inkPages.includes(pageHere) ? pageHere : inkPages[0])
  drawOnPage.current = (page = inkHere()) => {
    if (!key || page === undefined || readOnly) return
    letGo()
    setPanel(null)
    setLooks(false)
    setStudy(false)
    setBars(false)
    inkedPage.current = pageHere
    inkUi.set({ activeDrawing: pageInk(key, page), palette: null })
    setInking(true)
  }
  useEffect(() => {
    if (!inking || !key) return
    // done; or drawing somewhere else, such as in the note beside the book
    if (!activeInk?.startsWith(pageInk(key, 0).slice(0, -1))) return setInking(false)
    // the page was turned (also to the other of two, of which an upright screen shows one): on with the new one
    const page = inkHere()
    const turned = inkedPage.current !== pageHere
    inkedPage.current = pageHere
    if (page !== undefined && pageInk(key, page) !== activeInk && (turned || !inkPages.some((n) => pageInk(key, n) === activeInk))) inkUi.set({ activeDrawing: pageInk(key, page) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inking, key, activeInk, inkPages, pageHere])
  // undo never changes ink that's no longer on the screen
  useEffect(() => {
    inkUndo?.clear()
    // (the page went away under the Pencil: lifting it isn't heard)
    pen.current.down = false
  }, [inkUndo, inkPages, pageHere, passageOpen])
  // a passage's box closes: its drawing too, and one left empty isn't a drawing
  useEffect(() => {
    const id = picked?.id
    if (!id) return
    return () => {
      if (inkUi.get().activeDrawing === passageInk(id)) inkUi.set({ activeDrawing: null, palette: null })
      if (doc.isDestroyed || readOnlyRef.current) return
      const { drawingId, ...rest } = highlightsOf(doc).get(id) ?? {}
      if (drawingId && !hasInk(doc, drawingId)) highlightsOf(doc).set(id, rest as Omit<Highlight, 'id'>)
    }
  }, [doc, picked?.id])
  useEffect(
    () => () => {
      if (inkUi.get().activeDrawing?.startsWith(BOOK_INK)) inkUi.set({ activeDrawing: null, palette: null })
    },
    [],
  )

  const noteOf = (id: string) => {
    const m = getNotes(workspaceDoc).get(id)
    return m ? readNote(m) : null
  }
  /** `hidden`: it goes where the book's own folder doesn't protect it, so the link doesn't name the book */
  const quoteOf = (p: Picked, note: string, own: boolean, hidden = false): Quote => ({
    text: p.text,
    note,
    noteId,
    title: hidden ? '' : noteOf(noteId)?.title || book?.title || name,
    label: hidden ? 'In the book' : [own ? '' : book?.title, p.chapter].filter(Boolean).join(', ') || 'In the book',
    passage: { book: key!, cfi: p.cfi },
  })
  const copyPassage = async () => {
    if (!picked || !key) return
    const ok = await copyQuote(quoteOf(picked, '', false))
    showToast(ok ? 'Copied' : 'Couldn’t copy that')
    if (ok) letGo()
  }
  /** the note open beside the book; else the book's own, under it */
  const into = picked ? quoteTarget(noteId) : null
  const targetName = into?.name ?? ''
  const addPassage = () => {
    if (!picked || !key) return
    const own = !targetName
    const note = (picked.id && highlightsOf(doc).get(picked.id)?.note) || ''
    if (!addQuote(noteId, 'book', (ownNote, hidden) => quoteOf(picked, note, ownNote, hidden), !own, showToast)) return
    if (own) {
      const scroller = root.current?.closest('.editor')?.querySelector<HTMLElement>(':scope > .editor-scroll')
      showActionToast('Added to this book’s note', 'Show', () => {
        commandRef.current.onClose()
        // (it's at the end)
        if (scroller) setTimeout(() => jumpTo(scroller, 'bottom'), 60)
      })
    } else showToast(`Added to “${targetName}”`)
    letGo()
  }

  // a link to a passage in this book was followed
  const wanted = useStore(passageToShow, (s) => (s.at?.noteId === noteId ? s.at : null))
  useEffect(() => {
    if (!wanted || !key || status !== 'ready') return
    passageToShow.set({ at: null })
    if (wanted.book !== key) return showToast('That passage is in another book, which isn’t in this note any more')
    setLooks(false)
    setPicked(null)
    void goToPassage(wanted.cfi)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, key, status])

  // --- reading aloud (readAloud.ts) ------------------------------------------------------
  const pageClock = useRef<PageClock | null>(null)
  const [aloud, setAloud] = useState<AloudState>('off')
  /** the page is being turned to what's read, not by hand */
  const followed = useRef(false)
  const aloudFromHere = useRef<() => void>(() => undefined)
  const bookLang = useRef('')
  bookLang.current = book?.lang ?? ''
  // (a laid-out book held upright shows one page of two: the other is there, but hidden)
  const pages = () => (viewRef.current?.renderer.getContents() ?? []).filter((c) => c.doc?.body && c.index !== undefined && (!viewRef.current?.isFixedLayout || Boolean(c.doc.defaultView?.frameElement?.getClientRects().length))).sort((a, b) => a.index! - b.index!)
  const toSay = () => pages().flatMap((c) => sentencesOf(c.doc, bookLang.current))
  /** its first line is on the screen */
  const inSight = (r: Range) => {
    const frame = r.startContainer.ownerDocument?.defaultView?.frameElement as HTMLElement | null
    const box = host.current?.getBoundingClientRect()
    const line = [...r.getClientRects()].find((x) => x.width > 0 && x.height > 0)
    if (!frame || !box || !line) return false
    const f = frame.getBoundingClientRect()
    const by = f.width / (frame.offsetWidth || f.width)
    const [x, y] = [f.left + (line.left + 1) * by, f.top + ((line.top + line.bottom) / 2) * by]
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
  }
  const saidLast = useRef<Range | null>(null)
  /** where the reading aloud began */
  const aloudBegan = useRef<{ cfi: string; fraction: number } | null>(null)
  const byItself = async (f: () => Promise<unknown> | undefined) => {
    followed.current = true
    try {
      await f()
    } finally {
      followed.current = false
    }
  }
  const showSaid = (s: Sentence | null) => {
    const view = viewRef.current
    const before = saidLast.current
    saidLast.current = s?.range ?? null
    const page = s && pages().find((c) => c.doc === s.range.startContainer.ownerDocument)
    spoken.current = view && s && page ? view.getCFI(page.index!, s.range) : null
    drawHighlights.current()
    if (!view || !s || !page || inSight(s.range)) return
    // (scrolled away to look at something else: it stays there until the reading comes by)
    if (look.get().flow === 'scroll' && !view.isFixedLayout && before && before.startContainer.ownerDocument === page.doc && !inSight(before)) return
    void byItself(() => view.renderer.scrollToAnchor?.(s.range))
  }
  const nextToSay = async (): Promise<Sentence[] | null> => {
    const view = viewRef.current
    const at = pages()[0]?.index
    if (!view || at === undefined) return null
    const r = view.renderer
    await byItself(() => (r.nextSection ? r.nextSection() : view.next()))
    const now = pages()[0]?.index
    return now === undefined || now === at ? null : toSay()
  }
  const aloudPage = useRef({ showSaid, nextToSay })
  aloudPage.current = { showSaid, nextToSay }
  const [reader] = useState(
    () =>
      new ReadAloud({
        next: () => aloudPage.current.nextToSay(),
        show: (s) => aloudPage.current.showSaid(s),
        onSpeech: playing => pageClock.current?.speech(playing),
        onState: (s) => {
          pageClock.current?.reset()
          setAloud(s)
          if (s !== 'off') return
          // it has read on: a way back to the page it began on
          const [began, now] = [aloudBegan.current, viewRef.current?.lastLocation]
          aloudBegan.current = null
          if (began && now && !samePage(began, now)) setBack((b) => (b?.turns === 0 ? b : { ...began, turns: 0 }))
        },
        onProblem: (why) => showToast(why),
        local: () => isEncryptedNote(noteId),
      }),
  )
  useEffect(() => () => reader.stop(), [reader, attachmentId])
  aloudFromHere.current = () => {
    if (reader.state === 'off') return
    const all = toSay()
    const top = viewRef.current?.lastLocation?.range
    const { list, at } = startOn(all, inSight, top)
    // (between two chapters: the next one is on its way)
    if (all.length && top?.collapsed && top.startContainer === top.startContainer.ownerDocument?.body && !all.some((s) => inSight(s.range))) return
    reader.move(list, at)
  }
  busy.current = () => reader.state !== 'off' || Boolean(pickedRef.current || cursor.current || drawing || panel)
  const canRead = Boolean(book?.words) && canSpeak()
  /** from the selected words, or the top of the page */
  const readAloud = () => {
    if (!canRead) return showToast(book?.words ? 'This device can’t read aloud' : 'There’s no text in this book to read')
    const now = viewRef.current?.lastLocation
    const { list, at } = startOn(toSay(), inSight, now?.range, picked?.range)
    if (reader.state === 'off') aloudBegan.current = now ? { cfi: now.cfi, fraction: now.fraction ?? 0 } : null
    letGo()
    setStudy(false)
    setPanel(null)
    setBars(false)
    reader.play(list, at)
    if (reader.state === 'playing' && silentModeMutes() && !toldOfSilence) {
      toldOfSilence = true
      showToast('Hear nothing? Turn off silent mode on this device and turn up the volume. In a car, use the Nodaro app: CarPlay may not play a website’s voice.')
    }
  }

  // --- selecting without a finger or a mouse (pickWords.ts) ------------------------------
  const pageOf = (c: WordCursor) => pages().find((x) => x.doc === c.doc)
  const showWord = async () => {
    const [c, view] = [cursor.current, viewRef.current]
    if (!c || !view) return
    if (!inSight(c.word())) await byItself(() => view.renderer.scrollToAnchor?.(c.word()))
    const page = pageOf(c)
    // (going there puts the page's own selection at the word: so only now)
    if (cursor.current !== c || !page) return
    c.select()
    onWord.current = view.getCFI(page.index!, c.word())
    drawHighlights.current()
  }
  const stopChoosing = (keep = false) => {
    if (!cursor.current) return
    cursor.current = null
    onWord.current = null
    setChoosing(null)
    drawHighlights.current()
    if (!keep) letGo()
  }
  /** a cursor on the first word that shows (or at `from`) */
  const cursorAt = (from?: Range | null): WordCursor | null => {
    for (const p of pages()) {
      const c = new WordCursor(p.doc, p.doc.documentElement.lang || bookLang.current)
      const place = [from, viewRef.current?.lastLocation?.range].find((r) => r?.startContainer.ownerDocument === p.doc)
      if (c.put(place, inSight)) return c
    }
    return null
  }
  const usesPad = useStore(controller, (s) => s.pad)
  const padSettings = useSettings((s) => s.controller)
  const padOn = usesPad && !padSettings?.off ? usesPad : null
  const padSays = (a: 'press' | 'back') => buttonName(padOn!.kind, padButtons(padSettings?.buttons)[a])
  const chooseHint = padOn
    ? choosing === 'extend'
      ? `D-pad selects more, ${padSays('press')} is done`
      : `D-pad goes to a word, ${padSays('press')} starts there`
    : choosing === 'extend'
      ? 'Arrows select more, Enter is done'
      : 'Arrows go to a word, Shift + arrows select, Enter is done'
  /** offered in the menu too (a finger selects by holding) */
  const canChoose = Boolean(padOn) || Boolean(window.matchMedia?.('(any-hover: hover)').matches)
  const startChoosing = () => {
    if (status !== 'ready') return
    if (!book?.words) return showToast('There’s no text in this book to select')
    const c = cursorAt(picked && !picked.id ? picked.range : null)
    if (!c) return showToast('There’s no text on this page to select')
    if (drawing) stopDrawing()
    if (aloud === 'playing') reader.pause()
    letGo()
    setStudy(false)
    setLooks(false)
    setPanel(null)
    setBars(false)
    // (the keys are for the words now, not for the button that started it)
    if (root.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
    padFocus(null)
    cursor.current = c
    setChoosing('move')
    announce(`Select text. On “${c.word()}”. ${padOn ? `The D-pad goes to a word, ${padSays('press')} starts selecting there` : 'The arrow keys go to a word, Shift with them selects, Enter is done, Escape cancels'}`)
    void showWord()
  }
  const ENDS = 'A selection can’t go past the end of a chapter'
  const between = useRef(false)
  /** past a chapter's last word: on to the next one's first (or back to the one before) */
  const chooseChapter = async (on: boolean) => {
    const c = cursor.current
    if (!c || between.current) return
    between.current = true
    try {
      // (past ones that are only a picture)
      for (let i = 0; i < 20; i++) {
        const r = viewRef.current?.renderer
        const was = pages()[0]?.index
        await byItself(() => (on ? r?.nextSection?.() : r?.prevSection?.()))
        const page = pages()[0]
        if (cursor.current !== c) return
        if (!page || page.index === was) break
        const next = new WordCursor(page.doc, page.doc.documentElement.lang || bookLang.current)
        if (!next.putAtEnd(!on)) continue
        cursor.current = next
        announce(next.word().toString(), true)
        return void (await showWord())
      }
      showToast(on ? 'The book ends here' : 'The book starts here')
      // (it may have gone on to pictures: back onto words, if there are any)
      if (!pageOf(c)) chooseMove('right')
    } finally {
      between.current = false
    }
  }
  const chooseMove = (way: Way, shift = false) => {
    let c = cursor.current
    if (!c) return
    if (!pageOf(c)) {
      // (another chapter came meanwhile)
      cursor.current = c = cursorAt()
      if (!c) return stopChoosing()
      setChoosing('move')
      announce(c.word().toString())
      return void showWord()
    }
    const extend = shift || choosing === 'extend'
    const on = c.onward(way)
    if (!c.move(way, extend)) {
      // fixed pages, two at a time: over to the other
      const all = pages()
      const other = extend ? undefined : all[all.findIndex((x) => x.doc === c!.doc) + (on ? 1 : -1)]
      const next = other && new WordCursor(other.doc, other.doc.documentElement.lang || bookLang.current)
      if (!next?.putAtEnd(!on)) return extend ? showToast(ENDS) : void chooseChapter(on)
      cursor.current = c = next
    }
    announce(c.word().toString(), true)
    void showWord()
  }
  /** a page on (1) or back (-1) is in another chapter, or another page of a comic's kind */
  const leaves = (d: 1 | -1) => {
    const r = viewRef.current?.renderer
    if (r?.start === undefined || r.end === undefined || r.viewSize === undefined) return true
    // (pages: an empty one before the first and after the last)
    const spare = look.get().flow === 'scroll' ? 4 : r.end - r.start + 4
    return d === 1 ? r.end >= r.viewSize - spare : r.start <= spare
  }
  const choosePage = async (d: 1 | -1) => {
    if (choosing === 'extend' && leaves(d)) return showToast(ENDS)
    await turn(d)
    const c = cursor.current
    if (!c) return
    const extend = choosing === 'extend'
    if (!pageOf(c) || !c.put(viewRef.current?.lastLocation?.range, inSight, extend)) {
      cursor.current = cursorAt()
      if (!cursor.current) return stopChoosing()
      setChoosing('move')
    }
    announce(cursor.current!.word().toString(), true)
    void showWord()
  }
  const chooseMore = () => {
    if (!cursor.current) return
    cursor.current.hold()
    setChoosing('extend')
    announce('Selecting from here')
  }
  const chooseDone = () => {
    const c = cursor.current
    const page = c && pageOf(c)
    stopChoosing(Boolean(page))
    if (!c || !page) return
    c.select()
    const range = c.range()
    pick(page.index!, range)
    const words = range.toString().replace(/\s+/g, ' ')
    announce(`Selected: ${words.length > 200 ? `${words.slice(0, 200)}…` : words}`)
    // on to what can be done with them
    setTimeout(() => {
      const first = root.current?.querySelector<HTMLElement>('.book-act button')
      if (!first) return
      if (padOn) padFocus(first)
      else first.focus({ preventScroll: true })
    }, 60)
  }
  chooser.current = {
    start: startChoosing,
    stop: stopChoosing,
    key: (e) => {
      const way = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as Record<string, Way>)[e.key]
      if (way) chooseMove(way, e.shiftKey)
      else if (e.key === 'Escape') (stopChoosing(), announce('Cancelled'))
      else if (e.key === 'PageDown' || e.key === 'PageUp') void choosePage(e.key === 'PageDown' ? 1 : -1)
      else if ((e.key === 'Enter' || e.key === ' ') && (e.target as Element | null)?.closest?.('button')) return false
      else if (e.key === 'Enter') chooseDone()
      else if (e.key === ' ') chooseMore()
      else return false
      return true
    },
  }
  // (something else was opened over the page)
  useEffect(() => {
    if (panel || looks || study || inking) chooser.current.stop()
  }, [panel, looks, study, inking])

  // the screen stays on: most phones stop speaking when it goes off
  useEffect(() => {
    if (aloud !== 'playing') return
    let lock: { release: () => Promise<void> } | null = null
    let over = false
    const hold = () => {
      if (document.visibilityState !== 'visible') return
      void navigator.wakeLock
        ?.request('screen')
        .then((l) => (over ? void l.release() : (lock = l)))
        .catch(() => undefined)
    }
    hold()
    document.addEventListener('visibilitychange', hold)
    return () => {
      over = true
      document.removeEventListener('visibilitychange', hold)
      void lock?.release().catch(() => undefined)
    }
  }, [aloud])

  // --- asking, and flash cards ----------------------------------------------------------
  const noAi = book ? whyNoAi(noteId) : null
  const chatOn = useFeature('chat')
  const cardsOn = useFeature('flashcards')
  const refOf = (chapter?: { id: number; label: string }): BookRef => ({ key: key!, title: book!.title, attachmentId, name, ...(chapter ? { chapter } : {}) })
  const chapterHere = place?.tocItem?.id !== undefined ? { id: place.tocItem.id, label: place.tocItem.label?.trim() || 'This chapter' } : null
  const ask = (chapter?: { id: number; label: string }, words?: string, translate = false) => {
    if (!key || !book) return
    if (!book.words) return showToast('There’s no text in this book to ask about')
    if (noAi) return showToast(noAi)
    setStudy(false)
    setPanel(null)
    letGo()
    // (a question holds 1000 characters: a long passage is found by its start)
    const q = words?.replace(/\s+/g, ' ').replace(/[“”]/g, '"').trim() ?? ''
    askAboutBook(noteId, noteOf(noteId)?.title || book.title, refOf(chapter), q ? `${translate ? `Translate this into ${navigator.language}` : 'Explain this passage'}: “${q.length > 600 ? `${q.slice(0, 600).replace(/\s+\S*$/, '')}…` : q}”` : undefined)
  }
  /** cards from the selected words, or the highlight that was tapped: in a deck in this book's note */
  const cardsFromPassage = () => {
    if (!picked || !key) return showToast('Select some text in the book first')
    if (readOnly) return showToast('This note is read only, so cards can’t go in it')
    const label = picked.chapter || book?.title || name
    makeCardsFrom({ noteId, text: picked.text, src: { noteId, book: key, cfi: picked.cfi, label }, title: [picked.chapter, book?.title || name].filter(Boolean).join(' – ').slice(0, 80) })
    letGo()
  }
  /** the selected word goes to the words to remember, with its sentence (lib/words.ts) */
  const keepWord = () => {
    if (!picked || !key) return showToast('Select a word in the book first')
    if (readOnly) return showToast('This note is read only, so words can’t be saved in it')
    const label = picked.chapter || book?.title || name
    saveWord(doc, noteId, { text: picked.text, sentence: sentenceOf(picked.range), src: { noteId, book: key, cfi: picked.cfi, label } })
    letGo()
  }
  const [making, setMaking] = useState<number | null>(null)
  const makeCards = async (chapter: { id: number; label: string } | null) => {
    if (!key || !book) return
    if (!book.words) return showToast('There’s no text in this book to make cards from')
    if (noAi) return showToast(noAi)
    if (readOnly) return showToast('This note is read only, so cards can’t go in it')
    if (!chapter) return showToast('Go to a chapter first, or choose one in Contents')
    if (making !== null) return showToast('Cards are being made already: you can follow them in Jobs')
    setStudy(false)
    setMaking(chapter.id)
    showToast(`Making flash cards from “${chapter.label}”. They’ll be at the end of this book’s note; you can go on reading.`)
    const scroller = root.current?.closest('.editor')?.querySelector<HTMLElement>(':scope > .editor-scroll')
    try {
      await ensureBookText(noteId, refOf())
      const { jobId } = await api<{ jobId: string }>('POST', '/api/ai/flashcards', { noteId, book: { key, chapter: chapter.id }, unlocked: [...unlockedFolders.get().ids] })
      trackJob(jobId)
      const made = (await waitJob(jobId)).result
      const n = Number(made?.added ?? 0)
      const missed = made?.missed ? `. ${made.missed} of the chapter’s ${made.parts} parts gave none` : ''
      const text = n ? `${n} flash card${n === 1 ? '' : 's'} from “${chapter.label}” added to this book’s note${missed}` : 'Your AI only came up with cards that deck already has'
      if (n && scroller?.isConnected && root.current)
        showActionToast(text, 'Show', () => {
          commandRef.current.onClose()
          setTimeout(() => jumpTo(scroller, 'bottom'), 60)
        })
      else showToast(text)
    } catch (e) {
      // (null: cancelled in Jobs)
      const why = errorText(e)
      if (why) showToast(`No flash cards were made: ${why}`)
    } finally {
      setMaking(null)
    }
  }

  // --- a quiz after a chapter (chapterQuiz.tsx) ---------------------------------------------
  const quizzes = useChapterQuiz({
    doc,
    noteId,
    bookRef: book ? refOf() : null,
    toc: book?.toc ?? NO_TOC,
    readOnly: Boolean(readOnly),
    able: Boolean(book?.words) && !noAi && !readOnly && cardsOn,
    why: !book?.words ? 'There’s no text in this book to make a quiz from' : (noAi ?? (readOnly ? 'This note is read only, so a quiz can’t go in it' : 'Flash cards and quizzes are switched off in Settings')),
  })
  seen.current = quizzes.see
  const canQuiz = Boolean(book?.words) && cardsOn && !readOnly && Boolean(book?.toc.length)
  const quizHere = quizzes.chapterOf(place?.tocItem?.id)
  const startQuiz = (chapter: { id: number; label: string } | null) => {
    if (!chapter) return showToast('Go to a chapter first, or choose one in Contents')
    setStudy(false)
    setPanel(null)
    letGo()
    if (reader.state === 'playing') reader.pause()
    void quizzes.start(chapter)
  }

  // ⌘K, and what a controller's buttons can be given
  const doHighlight = () => {
    if (!picked) return showToast('Select some text in the book first')
    if (highlight()) letGo()
  }
  const askHere = () => (picked ? ask(undefined, picked.text) : ask())
  const draw = () => {
    if (readOnly) return showToast('This note is read only, so you can’t draw in its book')
    if (drawing) stopDrawing()
    else if (picked) drawAbout()
    else if (book?.fixed) drawOnPage.current()
    else showToast('Select some text in the book first: the drawing goes with it')
  }
  const toggleAloud = () => (aloud === 'playing' ? reader.pause() : aloud === 'paused' ? reader.resume() : readAloud())
  const commandRef = useRef({ toggleBookmark, onClose, select: startChoosing, highlight: doHighlight, draw, addPassage, askHere, toggleAloud, askChapter: () => {}, cardsFromPassage, keepWord, cards: () => {}, quiz: () => {}, stop: () => {} })
  commandRef.current = { toggleBookmark, onClose, select: startChoosing, highlight: doHighlight, draw, addPassage: () => (picked ? addPassage() : showToast('Select some text in the book first')),
    askHere,
    toggleAloud,
    cardsFromPassage,
    keepWord,
    askChapter: () => (chapterHere ? ask(chapterHere) : ask()),
    cards: () => void makeCards(chapterHere),
    quiz: () => startQuiz(quizHere),
    stop: () => reader.stop(),
  }
  const hasWords = Boolean(book?.words)
  useEffect(() => {
    if (secondary || status !== 'ready') return
    const S = 'This book'
    return registerCommands('book', [
      { id: 'book-next', label: 'Next page', section: S, shortcut: '→', keywords: 'turn forward flip', run: () => void turn(1) },
      { id: 'book-previous', label: 'Previous page', section: S, shortcut: '←', keywords: 'turn back flip', run: () => void turn(-1) },
      { id: 'book-larger', label: 'Zoom in (larger text)', section: S, shortcut: '+', keywords: 'zoom in font size bigger', run: () => resize(1) },
      { id: 'book-smaller', label: 'Zoom out (smaller text)', section: S, shortcut: '−', keywords: 'zoom out font size', run: () => resize(-1) },
      { id: 'book-contents', label: 'Contents', section: S, keywords: 'chapters toc', run: () => setPanel('contents') },
      { id: 'book-search', label: 'Search in the book', section: S, shortcut: '⌘F', keywords: 'find', run: () => setPanel('search') },
      { id: 'book-bookmark', label: 'Add or remove a bookmark', section: S, keywords: 'mark page', run: () => commandRef.current.toggleBookmark() },
      ...(hasWords ? [{ id: 'book-select', label: 'Select text', section: S, shortcut: 'S', keywords: 'words keyboard controller passage quote highlight', run: () => commandRef.current.select() }] : []),
      { id: 'book-highlight', label: 'Highlight the selected text', section: S, shortcut: 'H', keywords: 'mark colour color', run: () => commandRef.current.highlight() },
      { id: 'book-draw', label: 'Draw on this page, or about the selected text', section: S, keywords: 'pen pencil ink sketch handwriting', run: () => commandRef.current.draw() },
      { id: 'book-quote', label: 'Add the selected text to the note', section: S, keywords: 'quote passage copy', run: () => commandRef.current.addPassage() },
      { id: 'book-highlights', label: 'Highlights in this book', section: S, keywords: 'notes marks list', run: () => setPanel('highlights') },
      ...(chatOn ? [
      { id: 'book-ask', label: 'Ask about this book, or the selected text', section: S, keywords: 'ai question chat explain', run: () => commandRef.current.askHere() },
      { id: 'book-ask-chapter', label: 'Ask about this chapter', section: S, keywords: 'ai question chat summary summarise', run: () => commandRef.current.askChapter() },
      ] : []),
      ...(cardsOn ? [{ id: 'book-cards', label: 'Flash cards from this chapter', section: S, keywords: 'ai study deck learn', run: () => commandRef.current.cards() }, { id: 'book-quiz', label: 'Quiz on this chapter', section: S, keywords: 'ai test comprehension understand questions learn', run: () => commandRef.current.quiz() }, { id: 'book-cards-passage', label: 'Flash cards from the selected text', section: S, keywords: 'study deck learn cloze anki', run: () => commandRef.current.cardsFromPassage() }, { id: 'book-word', label: 'Save the selected word', section: S, keywords: 'vocabulary vocab dictionary meaning definition remember learn', run: () => commandRef.current.keepWord() }] : []),
      { id: 'book-aloud', label: 'Read aloud, or pause', section: S, keywords: 'speak voice listen audio play', run: () => commandRef.current.toggleAloud() },
      { id: 'book-aloud-stop', label: 'Stop reading aloud', section: S, keywords: 'speak voice audio', run: () => commandRef.current.stop() },
      { id: 'book-close', label: 'Close the book', section: S, keywords: 'back to the note', run: () => commandRef.current.onClose() },
    ])
  }, [secondary, status, turn, resize, chatOn, cardsOn, hasWords])

  // A controller: the D-pad and the shoulder buttons turn pages, the triggers change the size. A goes
  // to the buttons (the bars, or an open panel), where the D-pad moves between them; B leaves again.
  const pad = useRef<Omit<PadUser, 'el'>>({ on: () => false })
  const toButtons = (sel: string) => setTimeout(() => padFocus(root.current?.querySelector<HTMLElement>(sel) ?? null), 60)
  pad.current = {
    on: (a) => {
      const view = viewRef.current
      if (cursor.current) {
        if (a === 'up' || a === 'down' || a === 'left' || a === 'right') chooseMove(a)
        else if (a === 'press') choosing === 'extend' ? chooseDone() : chooseMore()
        else if (a === 'back') (stopChoosing(), announce('Cancelled'))
        else if (a === 'next' || a === 'previous') void choosePage(a === 'next' ? 1 : -1)
        else if (a === 'zoomIn' || a === 'zoomOut') resize(a === 'zoomIn' ? 1 : -1)
        // (the rest is for the page, or the app)
        else return (stopChoosing(), pad.current.on(a, false))
        return true
      }
      const inButtons = padIsIn(root.current)
      if (a === 'back') {
        if (drawing) stopDrawing()
        else if (picked) letGo()
        else if (panel) setPanel(null)
        else if (looks) setLooks(false)
        else if (study) setStudy(false)
        else if (inButtons) setBars(false)
        else onClose()
        padFocus(null)
        return true
      }
      if (!view || status !== 'ready') return false
      if (a === 'next' || a === 'previous') void turn(a === 'next' ? 1 : -1)
      else if (a === 'zoomIn' || a === 'zoomOut') resize(a === 'zoomIn' ? 1 : -1)
      else if (a === 'more') {
        showToast(here.length ? 'Bookmark removed' : 'Page bookmarked')
        toggleBookmark()
      } else if (a === 'contents') {
        setLooks(false)
        setPanel((p) => (p ? null : 'contents'))
        if (panel) padFocus(null)
        else toButtons('.book-list .book-toc.on, .book-list button, .book-tabs button')
      } else if (inButtons) return false
      else if (a === 'press') {
        setBars(true)
        toButtons(picked ? '.book-act button' : panel ? '.book-list button, .book-tabs button' : looks || study ? '.book-look button' : '.book-top [aria-label="Contents"]')
      } else if (a === 'left' || a === 'right') void side(a)
      else if (a === 'up' || a === 'down') onKey.current(new KeyboardEvent('keydown', { key: a === 'up' ? 'ArrowUp' : 'ArrowDown' }))
      else return false
      return true
    },
    scroll: (dx, dy, flick) => {
      if (padIsIn(root.current)) return false
      const r = viewRef.current?.renderer
      // a page larger than the screen (a comic, zoomed in) moves about
      if (viewRef.current?.isFixedLayout && (r?.hasAttribute('zoom') || (dy && r?.room?.(dy > 0 ? 'down' : 'up')))) r!.scrollBy(dx, dy)
      else if (look.get().flow === 'scroll' && !viewRef.current?.isFixedLayout) r?.drag?.(dy)
      else if (flick === 'left' || flick === 'right') void side(flick)
      else if (flick) void onward(flick === 'down' ? 1 : -1)
      return true
    },
  }
  useEffect(() => registerPad({ el: () => root.current, on: (a, held) => pad.current.on(a, held), scroll: (...by) => pad.current.scroll!(...by) }), [])

  // the place in the book, said aloud once a page has settled (while it's read aloud, that says enough)
  const saidPlace = useRef({ cfi: '', chapter: '' })
  useEffect(() => {
    if (status !== 'ready' || !place) return
    const t = setTimeout(() => {
      const [was, label] = [saidPlace.current, place.tocItem?.label?.trim() ?? '']
      if (was.cfi === place.cfi) return
      saidPlace.current = { cfi: place.cfi, chapter: label }
      // (its slider says where it is by itself)
      if (aloud === 'playing' || cursor.current || document.activeElement?.matches('.book-where input')) return
      const at = book?.fixed && place.section ? `Page ${place.section.current + 1} of ${place.section.total}` : pct(place.fraction ?? 0)
      announce([!was.cfi && (book?.title ?? ''), label !== was.chapter && label, at].filter(Boolean).join(', '))
    }, 700)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, status])

  // --- drawing it -----------------------------------------------------------------------
  const [drag, setDrag] = useState<number | null>(null)
  const fraction = place?.fraction ?? 0
  const chapter = place?.tocItem?.label?.trim() ?? ''
  const minutes = Math.round(place?.time?.section ?? 0)
  const error = typeof status === 'object' ? status.error : null
  const shown = bars || Boolean(error) || status === 'loading'
  const last = place?.section ? place.section.current >= place.section.total - 1 : false
  const commit = () => {
    if (drag === null) return
    void jump({ fraction: drag }, true)
    setDrag(null)
  }
  return (
    <UndoContext.Provider value={inkUndo}>
    <div className={`book-reader${shown ? ' bars' : ''}${atEdge ? ' at-edge' : ''}${inking ? ' inking' : ''}`} onPointerDownCapture={onPen} onPointerMoveCapture={onPen} onPointerUpCapture={onPen} onPointerCancelCapture={onPen} data-page={l.page} data-fixed={book?.fixed || undefined} data-aloud={aloud !== 'off' || undefined} data-swipes={l.flow === 'pages' || book?.fixed || undefined} ref={root} aria-label={`Book: ${book?.title ?? name}`} role="region">
      <div className="book-page" ref={host} onPointerDown={(e) => (pointer.current = e.pointerType)} onClick={(e) => tapAt(e.clientX, e.clientY)} onWheel={(e) => onWheel(e.nativeEvent)} />
      {book?.fixed &&
        viewRef.current &&
        inkPages.map((n) => (
          <PageInk key={n} view={viewRef.current!} page={n} doc={doc} drawingId={pageInk(book.key, n)} on={inking} editable={!readOnly} palm={palm} onTap={(x, y) => viewRef.current && tapInPage(viewRef.current, x, y)} onWheel={onWheel} />
        ))}
      {atEdge &&
        ['', ' at-right'].map((c) => (
          <div key={c} className={`book-edge${c}`} ref={edgeStrip} onPointerDown={(e) => (pointer.current = e.pointerType)} onClick={(e) => tapAt(e.clientX, e.clientY)} onWheel={(e) => onWheel(e.nativeEvent)} />
        ))}
      <div className="book-sheet" ref={sheet} hidden aria-hidden />
      {pinched && (
        <div className="book-size" role="status">
          {l.size}%
        </div>
      )}
      {status === 'loading' && (
        <div className="book-message">
          <Loader2 className="spin" size={22} aria-label="Opening the book" />
          {got !== null && <p>Downloading the book… {Math.round(got * 100)}%</p>}
        </div>
      )}
      {error && (
        <div className="book-message" role="alert">
          <BookOpen size={26} aria-hidden />
          <p>{error}</p>
          <div className="row">
            <button type="button" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
            <button type="button" className="primary" onClick={onClose}>
              Back to the note
            </button>
          </div>
        </div>
      )}

      <div className="book-top" inert={!shown}>
        {onTogglePanels && (
          <button className="icon" aria-label={fullScreen ? 'Show notes' : 'Hide panels'} title={fullScreen ? 'Show folders and notes' : 'Hide folders / full screen'} onClick={onTogglePanels}>
            {fullScreen ? <PanelLeftOpen size={19} /> : <PanelLeft size={19} />}
          </button>
        )}
        <button className="icon" aria-label="Back to the note" title="Back to the note" onClick={onClose}>
          <ArrowLeft size={19} />
        </button>
        <span className="book-title" title={book?.title}>
          <b>{book?.title ?? name}</b>
          {book?.author && <small>{book.author}</small>}
        </span>
        <button className={`icon${panel === 'contents' ? ' on' : ''}`} aria-label="Contents" title="Contents, highlights and bookmarks" disabled={status !== 'ready'} onClick={() => openPanel('contents')}>
          <List size={19} />
        </button>
        <button className={`icon${panel === 'search' ? ' on' : ''}`} aria-label="Search in the book" title="Search (⌘F)" disabled={status !== 'ready'} onClick={() => openPanel('search')}>
          <Search size={18} />
        </button>
        {book?.words && (chatOn || cardsOn || canRead || canChoose) && (
          <button className={`icon${study ? ' on' : ''}`} aria-label="Ask, flash cards and read aloud" aria-expanded={study} title="Ask, flash cards and read aloud" disabled={status !== 'ready'} onClick={() => (setPanel(null), setLooks(false), setStudy((v) => !v))}>
            <Sparkles size={18} />
          </button>
        )}
        {book?.fixed && !readOnly && (
          <button className={`icon${inking ? ' on' : ''}`} aria-label="Draw on the page" aria-pressed={inking} title="Draw on the page" disabled={status !== 'ready'} onClick={draw}>
            <PenLine size={18} />
          </button>
        )}
        <button className={`icon${looks ? ' on' : ''}`} aria-label="Text and page" aria-expanded={looks} title="Text, colours and page turning" disabled={status !== 'ready'} onClick={() => (setPanel(null), setStudy(false), setLooks((v) => !v))}>
          <span className="book-aa">Aa</span>
        </button>
        <button className={`icon${here.length ? ' marked' : ''}`} aria-label={here.length ? 'Remove the bookmark' : 'Bookmark this page'} aria-pressed={here.length > 0} title="Bookmark" disabled={status !== 'ready'} onClick={toggleBookmark}>
          <BookmarkIcon size={18} fill={here.length ? 'currentColor' : 'none'} />
        </button>
      </div>
      {!shown && here.length > 0 && <BookmarkIcon className="book-ribbon" size={22} fill="currentColor" aria-label="Bookmarked" />}

      {status === 'ready' && (
        <div className="book-bottom" inert={!shown}>
          <button className="icon" aria-label={book?.rtl ? 'Next page' : 'Previous page'} onClick={() => void side('left').then(() => setBars(true))}>
            <ChevronLeft size={20} />
          </button>
          <div className="book-where">
            <input
              type="range"
              min={0}
              max={1}
              step={0.001}
              value={drag ?? fraction}
              dir={book?.rtl ? 'rtl' : undefined}
              aria-label="Place in the book"
              aria-valuetext={pct(drag ?? fraction)}
              onChange={(e) => setDrag(Number(e.target.value))}
              onPointerUp={commit}
              onKeyUp={commit}
              onBlur={commit}
            />
            <small>
              <span>{drag === null ? chapter : ''}</span>
              <span>{[drag === null && book && !book.fixed && minutes > 0 ? `${minutes} min left in chapter` : '', pct(drag ?? fraction)].filter(Boolean).join(' · ')}</span>
            </small>
          </div>
          <button className="icon" aria-label={book?.rtl ? 'Previous page' : 'Next page'} onClick={() => void side('right').then(() => setBars(true))}>
            <ChevronRight size={20} />
          </button>
        </div>
      )}

      {/* over the page, above the bar: where else you were, and the next chapter when scrolling */}
      <div className="book-pills">
        {choosing && (
          <div className="book-pill book-choosing" role="group" aria-label="Select text">
            <span>{chooseHint}</span>
            <button className="icon" aria-label="Stop selecting" title="Stop selecting (Esc)" onClick={() => stopChoosing()}>
              <X size={15} />
            </button>
          </div>
        )}
        {offer && (
          <div className="book-pill" role="status">
            <span>
              You were at {pct(offer.fraction)} on {yours(offer.on)}
            </span>
            <button onClick={() => (setOffer(null), void jump(offer.cfi || { fraction: offer.fraction }))}>Go there</button>
            <button className="icon" aria-label="Stay here" title="Stay here" onClick={() => setOffer(null)}>
              <X size={15} />
            </button>
          </div>
        )}
        {/* (until the page is turned, then with the bars: it's over the text) */}
        {back && !offer && (shown || back.turns === 0) && (
          <button
            className="book-pill"
            onClick={() => {
              const to = back.cfi
              setBack(null)
              jumped.current = true
              void viewRef.current?.goTo(to)
            }}
          >
            <Undo2 size={15} /> {back.from && back.turns === 0 ? `This is where you were on ${yours(back.from)}. Back to ${pct(back.fraction)}` : `Back to ${pct(back.fraction)}`}
          </button>
        )}
        {quizzes.card && !choosing && !picked && !inking && <ChapterCard card={quizzes.card} start={() => startQuiz(quizzes.card!.chapter)} accept={quizzes.accept} putAway={quizzes.putAway} />}
        {edge.top && (place?.section?.current ?? 0) > 0 && !edge.bottom && shown && (
          <button className="book-pill" onClick={() => void viewRef.current?.renderer.prevSection?.()}>
            Previous chapter
          </button>
        )}
        {edge.bottom && !last && (
          <button className="book-pill" onClick={() => void viewRef.current?.renderer.nextSection?.()}>
            Continue <ChevronRight size={15} />
          </button>
        )}
      </div>

      {/* drawing about a passage: the hand holding the Pencil doesn't turn the page under the box */}
      {drawing && !inking && <div className="book-ink-shield" onClick={() => !palm() && stopDrawing()} />}
      {picked && (
        <PassageBox
          localOnly={isEncryptedNote(noteId)}
          word={isWord(picked.text) ? bareWord(picked.text) : undefined}
          key={picked.id ?? 'selection'}
          top={picked.top}
          mark={open}
          startOnNote={Boolean(picked.write)}
          readOnly={readOnly}
          target={targetName}
          onTouch={() => (actTouched.current = Date.now())}
          onColor={(c) => {
            // (its own colour again: not highlighted any more)
            if (open?.color === c) return unhighlight(open.id)
            if (highlight(c) && !picked.id) letGo()
          }}
          onWrite={() => {
            const id = highlight()
            if (!id) return
            letGo()
            setPicked({ ...picked, id, write: true })
          }}
          onNote={(note) => open && change(open.id, { note })}
          onDraw={readOnly ? undefined : drawAbout}
          ink={open && passageOpen && (drawingOf(doc, open) || activeInk === passageOpen) ? <PassageInk key={l.page} doc={doc} drawingId={passageOpen} editable={!readOnly} /> : null}
          onAsk={book?.words && !noAi && chatOn ? (translate) => ask(undefined, picked.text, translate) : undefined}
          onCards={cardsOn && !readOnly ? cardsFromPassage : undefined}
          onWord={cardsOn && !readOnly && isWord(picked.text) ? keepWord : undefined}
          onAloud={canRead ? readAloud : undefined}
          onCopy={() => void copyPassage()}
          onAdd={addPassage}
          onRemove={() => open && unhighlight(open.id)}
          onClose={letGo}
        />
      )}
      {drawing && (
        <>
          <InkToolbar convert={false} />
          <PencilPalette />
        </>
      )}
      {/* (a finger or the mouse may be what draws) */}
      {inking && (
        <div className="book-ink-turn">
          <button className="icon" aria-label={book?.rtl ? 'Next page' : 'Previous page'} onClick={() => void side('left')}>
            <ChevronLeft size={20} />
          </button>
          {/* (on a phone the tools' own is scrolled out of sight) */}
          <button className="book-pill" onClick={stopDrawing}>
            Done
          </button>
          <button className="icon" aria-label={book?.rtl ? 'Previous page' : 'Next page'} onClick={() => void side('right')}>
            <ChevronRight size={20} />
          </button>
        </div>
      )}
      {aloud !== 'off' && <AloudBar state={aloud} reader={reader} local={isEncryptedNote(noteId)} />}
      {study && book && (
        <div className="book-look book-study" role="group" aria-label="Ask, flash cards and read aloud">
          {noAi && (chatOn || cardsOn) ? (
            <p className="hint">{noAi}</p>
          ) : (
            <>
              {chatOn && (
                <button type="button" onClick={() => ask()}>
                  <MessageCircleQuestion size={18} /> <span>Ask about this book</span>
                </button>
              )}
              {chapterHere && (
                <>
                  {chatOn && (
                    <button type="button" onClick={() => ask(chapterHere)}>
                      <MessageCircleQuestion size={18} /> <span>Ask about “{chapterHere.label}”</span>
                    </button>
                  )}
                  {cardsOn && !readOnly && (
                    <button type="button" disabled={making !== null} onClick={() => void makeCards(chapterHere)}>
                      {making !== null ? <Loader2 className="spin" size={18} /> : <Layers size={18} />} <span>{making !== null ? 'Making flash cards…' : `Flash cards from “${chapterHere.label}”`}</span>
                    </button>
                  )}
                </>
              )}
              {canQuiz && (
                <>
                  {quizHere && (
                    <button type="button" disabled={quizzes.making !== null} onClick={() => startQuiz(quizHere)}>
                      {quizzes.making !== null ? <Loader2 className="spin" size={18} /> : <ListChecks size={18} />} <span>{quizzes.making !== null ? 'Making a quiz…' : `Quiz on “${quizHere.label}”`}</span>
                    </button>
                  )}
                  {[...quizzes.later]
                    .filter((id) => id !== quizHere?.id && id !== quizzes.making && quizzes.labelOf(id))
                    .slice(0, 3)
                    .map((id) => (
                      <button key={id} type="button" onClick={() => startQuiz({ id, label: quizzes.labelOf(id) })}>
                        <ListChecks size={18} /> <span>For later: quiz on “{quizzes.labelOf(id)}”</span>
                      </button>
                    ))}
                  {/* (a book with fixed pages doesn't say where a chapter ends) */}
                  {!book.fixed && <label className="book-study-switch">
                    <span>Offer a quiz after each chapter</span>
                    <span className="switch">
                      <input type="checkbox" role="switch" checked={quizzes.on} onChange={(e) => quizzes.setOn(e.target.checked)} />
                      <span />
                    </span>
                  </label>}
                </>
              )}
            </>
          )}
          {canRead && (
            <button type="button" onClick={readAloud}>
              <Volume2 size={18} /> <span>Read aloud from this page</span>
            </button>
          )}
          {canChoose && (
            <button type="button" onClick={startChoosing}>
              <TextSelect size={18} /> <span>{padOn ? 'Select text with the controller' : 'Select text with the keyboard'}</span>
            </button>
          )}
        </div>
      )}
      {quizzes.open && (
        <Suspense fallback={null}>
          <ChapterQuizSheet doc={doc} noteId={noteId} title={quizzes.titleOf(quizzes.open.id)} label={quizzes.open.label} onClose={quizzes.close} onDone={quizzes.done} />
        </Suspense>
      )}
      {looks && <LookPanel l={l} fixed={Boolean(book?.fixed)} onSize={resize} rtl={book?.comic ? book.rtl : null} onRtl={setRtl} />}
      {panel && book && (
        <>
          <button className="book-shade" aria-label="Close" tabIndex={-1} onClick={() => setPanel(null)} />
          <aside className="book-panel" aria-label="Contents, highlights, bookmarks and search">
            <div className="book-tabs" role="tablist">
              {(['contents', 'highlights', 'bookmarks', 'search'] as const).map((t) => (
                <button key={t} role="tab" aria-selected={panel === t} className={panel === t ? 'on' : ''} onClick={() => setPanel(t)}>
                  {t === 'contents' ? 'Contents' : t === 'highlights' ? 'Highlights' : t === 'bookmarks' ? 'Bookmarks' : 'Search'}
                </button>
              ))}
              <button className="icon" aria-label="Close" onClick={() => setPanel(null)}>
                <X size={17} />
              </button>
            </div>
            <div className="book-list">
              {panel === 'contents' && (book.toc.length ? <Toc items={book.toc} current={place?.tocItem?.id} onGo={(href) => void jump(href)} making={making} {...(book.words && !noAi ? { onAsk: chatOn ? ask : undefined, onCards: readOnly || !cardsOn ? undefined : (c: { id: number; label: string }) => void makeCards(c), ...(canQuiz ? { onQuiz: startQuiz, quizScores: quizzes.scores(), quizLater: quizzes.later, quizMaking: quizzes.making } : {}) } : {})} /> : <p className="hint">This book has no table of contents.</p>)}
              {panel === 'highlights' &&
                (highlights.length ? (
                  inBookOrder(highlights).map((h) => (
                    <div key={h.id} className="book-mark">
                      <i style={{ background: `var(--mark-${h.color})` }} role="img" aria-label={h.color} />
                      <button onClick={() => void goToPassage(h.cfi)}>
                        <small>{[h.label, pct(h.fraction)].filter(Boolean).join(' · ')}</small>
                        <span>{h.text}</span>
                        {h.note && <em>{h.note}</em>}
                      </button>
                      {hasInk(doc, passageInk(h.id)) && <PenLine className="book-drawn" size={15} role="img" aria-label="Has a drawing" />}
                      {!readOnly && (
                        <button className="icon" aria-label="Remove this highlight" title="Remove" onClick={() => unhighlight(h.id)}>
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="hint">No highlights yet. Select some text in the book, then choose a colour.</p>
                ))}
              {panel === 'bookmarks' &&
                (marks.length ? (
                  marks.map((m) => (
                    <div key={m.id} className="book-mark">
                      <button onClick={() => void jump(m.cfi)}>
                        <small>{[m.label, pct(m.fraction)].filter(Boolean).join(' · ')}</small>
                        <span>{m.text || 'Bookmark'}</span>
                      </button>
                      <button className="icon" aria-label="Remove this bookmark" title="Remove" onClick={() => bookmarksOf(doc).delete(m.id)}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))
                ) : (
                  <p className="hint">No bookmarks yet. The ribbon at the top right marks the page you’re on.</p>
                ))}
              {panel === 'search' && <BookSearch view={viewRef.current} onGo={(cfi) => void jump(cfi)} />}
            </div>
          </aside>
        </>
      )}
    </div>
    </UndoContext.Provider>
  )
}

interface Picked {
  /** the highlight that was tapped, or that the selected words are in; none: other selected words */
  id?: string
  cfi: string
  range: Range
  text: string
  chapter: string
  /** its box goes to the top of the page */
  top: boolean
  /** start writing its note */
  write?: boolean
}

/** short enough to be a word or a phrase to remember */
const isWord = (text: string) => {
  const word = bareWord(text)
  return word.length > 0 && word.length <= 60 && word.split(' ').length <= 5
}

/** seconds without anything happening before opening a book counts as stuck */
const SLOW_S = 40

/** For selected words, or a highlight that was tapped: its colour, its note, and copying it. */
function PassageBox({
  localOnly,
  word,
  top,
  mark,
  startOnNote,
  readOnly,
  target,
  onTouch,
  onColor,
  onWrite,
  onNote,
  onDraw,
  ink,
  onAsk,
  onCards,
  onWord,
  onAloud,
  onCopy,
  onAdd,
  onRemove,
  onClose,
}: {
  top: boolean
  /** the highlight; undefined: selected words */
  mark?: Highlight
  startOnNote: boolean
  readOnly?: boolean
  /** the note beside the book ('': none, the book's own) */
  target: string
  onTouch: () => void
  onColor: (c: MarkColor) => void
  onWrite: () => void
  onNote: (note: string) => void
  /** none: read only */
  onDraw?: () => void
  /** its drawing */
  ink: ReactNode
  /** none: your AI can't read this book (an encrypted folder) */
  onAsk?: (translate?: boolean) => void
  localOnly: boolean
  word?: string
  onCards?: () => void
  /** none: more than a word or a phrase is selected */
  onWord?: () => void
  onAloud?: () => void
  onCopy: () => void
  onAdd: () => void
  onRemove: () => void
  onClose: () => void
}) {
  const [note, setNote] = useState(mark?.note ?? '')
  // kept as you write, and when the box closes
  const unsaved = useRef<string | null>(null)
  const save = useRef(onNote)
  save.current = onNote
  const keep = () => {
    if (unsaved.current !== null) save.current(unsaved.current.trim())
    unsaved.current = null
  }
  useEffect(() => {
    if (unsaved.current === null) return
    const t = setTimeout(keep, 600)
    return () => clearTimeout(t)
  }, [note])
  useEffect(() => keep, [])
  return (
    <div
      className={`book-act${top ? ' top' : ''}${mark && !readOnly ? ' opened' : ''}${ink ? ' drawn' : ''}`}
      role="dialog"
      aria-label={mark ? 'Highlight' : 'Selected text'}
      onPointerDown={(e) => {
        onTouch()
        // the words stay selected
        if (!(e.target as HTMLElement).closest('textarea')) e.preventDefault()
      }}
    >
      <div className="book-colors">
        {!readOnly &&
          MARK_COLORS.map((c) => (
            <button key={c} type="button" aria-label={`Highlight in ${c}`} title={mark?.color === c ? `Highlighted in ${c}: press to remove it` : c[0].toUpperCase() + c.slice(1)} aria-pressed={mark?.color === c} onClick={() => onColor(c)}>
              <i style={{ background: `var(--mark-${c})` }}>{mark?.color === c && <Check size={15} strokeWidth={3} aria-hidden />}</i>
            </button>
          ))}
        {onDraw && (
          <button type="button" className="icon" aria-label="Draw about this passage" title="Draw about this passage" onClick={() => (keep(), onDraw())}>
            <PenLine size={17} />
          </button>
        )}
        {onAloud && (
          <button type="button" className="icon" aria-label="Read aloud from here" title="Read aloud from here" onClick={() => (keep(), onAloud())}>
            <Volume2 size={17} />
          </button>
        )}
        <button type="button" className="icon" aria-label="Close" title="Close" onClick={onClose}>
          <X size={17} />
        </button>
      </div>
      {ink}
      {mark &&
        !readOnly && (
          <textarea
            autoFocus={startOnNote}
            value={note}
            rows={2}
            placeholder="Your note about this…"
            aria-label="Your note about this passage"
            onChange={(e) => {
              unsaved.current = e.target.value
              setNote(e.target.value)
            }}
            onBlur={keep}
          />
        )}
      {mark && readOnly && mark.note && <p className="book-note">{mark.note}</p>}
      <div className="book-does">
        {onAsk && (
          <button type="button" onClick={() => (keep(), onAsk())} title="Ask your AI about this passage">
            <MessageCircleQuestion size={16} /> Ask
          </button>
        )}
        {!mark && !readOnly && (
          <button type="button" onClick={onWrite} title="Highlight it and write a note about it">
            <StickyNote size={16} /> Note
          </button>
        )}
        {onCards && (
          <button type="button" onClick={() => (keep(), onCards())} title="Make flash cards from it, with a link back to its place">
            <Layers size={16} /> Cards
          </button>
        )}
        {word && <WordLookup localOnly={localOnly} key={word} word={word} translate={onAsk ? () => (keep(), onAsk(true)) : undefined} />}
        {onWord && (
          <button type="button" className="word" onClick={() => (keep(), onWord())} title="Save it to your words to remember, with its sentence and what it means">
            <BookA size={16} /> Save word
          </button>
        )}
        <button type="button" onClick={onCopy} title="Copy the text, with a link back to its place">
          <Copy size={16} /> Copy
        </button>
        <button type="button" className="wide" onClick={() => (keep(), onAdd())} title={target ? `Add it to “${target}”, with a link back to its place` : 'Add it to the note this book is in, with a link back to its place'}>
          <QuoteIcon size={16} /> <span>{target ? `Add to “${target}”` : 'Add to note'}</span>
        </button>
        {mark && !readOnly && (
          <button type="button" onClick={onRemove} aria-label="Remove this highlight" title="Remove this highlight">
            <Trash2 size={16} />
          </button>
        )}
      </div>
    </div>
  )
}

/** Whether a bookmark is on the page shown (`page`: from its first to its last character). */
export function onPage(mark: string, page: string): boolean {
  const start = collapse(page)
  const end = collapse(page, true)
  return compare(mark, start) === 0 || (compare(start, mark) < 0 && compare(mark, end) < 0)
}

/** whether a kept place is on the page shown */
function samePage(p: { cfi: string; fraction?: number }, page: { cfi: string; fraction?: number } | null | undefined): boolean {
  if (!page) return false
  if (!p.cfi) return Math.abs((p.fraction ?? 0) - (page.fraction ?? 0)) < 0.003
  try {
    return onPage(collapse(p.cfi), page.cfi)
  } catch {
    return Math.abs((p.fraction ?? 0) - (page.fraction ?? 0)) < 0.003
  }
}

/** "your iPad" */
const yours = (device: string) => (device.startsWith('another') ? device : `your ${device}`)

const NO_TOC: TocItem[] = []
const labelOf = (t: TocItem) => t.label?.trim() || 'Untitled'

/** While it's read aloud: back a sentence, pause, on a sentence, how fast, whose voice, stop. */
function AloudBar({ state, reader, local }: { state: AloudState; reader: ReadAloud; local: boolean }) {
  const [, again] = useState(0)
  // (the voices can arrive later)
  useEffect(() => {
    const more = () => again((n) => n + 1)
    const voice = synth()
    voice.addEventListener?.('voiceschanged', more)
    return () => voice.removeEventListener?.('voiceschanged', more)
  }, [])
  const voices = voicesFor(reader.lang, local)
  return (
    <div className="book-aloud" role="group" aria-label="Reading aloud">
      <button type="button" className="icon" aria-label="Back a sentence" title="Back a sentence" onClick={() => reader.skip(-1)}>
        <SkipBack size={18} />
      </button>
      <button type="button" className="icon" aria-label={state === 'playing' ? 'Pause' : 'Go on reading aloud'} title={state === 'playing' ? 'Pause' : 'Go on'} onClick={() => (state === 'playing' ? reader.pause() : reader.resume())}>
        {state === 'playing' ? <Pause size={20} /> : <Play size={20} />}
      </button>
      <button type="button" className="icon" aria-label="On a sentence" title="On a sentence" onClick={() => reader.skip(1)}>
        <SkipForward size={18} />
      </button>
      <select aria-label="Speed" value={ReadAloud.rate()} onChange={(e) => (reader.setRate(Number(e.target.value)), again((n) => n + 1))}>
        {RATES.map((r) => (
          <option key={r} value={r}>
            {r}×
          </option>
        ))}
      </select>
      {voices.length > 1 && (
        <select className="book-voice" aria-label="Voice" value={voiceFor(reader.lang, local)?.voiceURI} onChange={(e) => (reader.setVoice(e.target.value), again((n) => n + 1))}>
          {voices.map((v) => (
            <option key={v.voiceURI} value={v.voiceURI}>
              {v.name}
              {v.localService ? '' : ' (online)'}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="icon" aria-label="Stop reading aloud" title="Stop" onClick={() => reader.stop()}>
        <Square size={16} fill="currentColor" />
      </button>
    </div>
  )
}

interface ChapterActions {
  onAsk?: (chapter: { id: number; label: string }) => void
  onCards?: (chapter: { id: number; label: string }) => void
  /** the chapter cards are being made from */
  making?: number | null
  onQuiz?: (chapter: { id: number; label: string }) => void
  /** how the quiz on a chapter went, in percent; the ones left for later; the one being made */
  quizScores?: Map<number, number>
  quizLater?: Set<number>
  quizMaking?: number | null
}
function Toc({ items, current, onGo, depth = 0, ...more }: { items: TocItem[]; current?: number; onGo: (href: string) => void; depth?: number } & ChapterActions) {
  const { onAsk, onCards, making = null, onQuiz, quizScores, quizLater, quizMaking = null } = more
  const at = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    at.current?.scrollIntoView?.({ block: 'center' })
  }, [])
  return (
    <>
      {items.map((t, i) => (
        <div key={t.id ?? i}>
          <div className="book-chapter">
          <button ref={t.id === current ? at : undefined} className={`book-toc${t.id !== undefined && t.id === current ? ' on' : ''}`} style={{ paddingLeft: 14 + depth * 16 }} disabled={!t.href} onClick={() => t.href && onGo(t.href)}>
            {t.label?.trim() || 'Untitled'}
          </button>
          {t.id !== undefined && onAsk && (
            <button className="icon" aria-label={`Ask about “${labelOf(t)}”`} title="Ask about this chapter" onClick={() => onAsk({ id: t.id!, label: labelOf(t) })}>
              <MessageCircleQuestion size={16} />
            </button>
          )}
          {t.id !== undefined && onCards && (
            <button className="icon" aria-label={`Flash cards from “${labelOf(t)}”`} title="Make flash cards from this chapter" disabled={making !== null} onClick={() => onCards({ id: t.id!, label: labelOf(t) })}>
              {making === t.id ? <Loader2 className="spin" size={16} /> : <Layers size={16} />}
            </button>
          )}
          {t.id !== undefined && onQuiz && (
            <button
              className={`icon${quizLater?.has(t.id) ? ' book-quiz-later' : ''}`}
              aria-label={`Quiz on “${labelOf(t)}”${quizScores?.has(t.id) ? `, last time ${quizScores.get(t.id)}%` : quizLater?.has(t.id) ? ', left for later' : ''}`}
              title={quizScores?.has(t.id) ? 'How the quiz on this chapter went' : 'Quiz on this chapter'}
              disabled={quizMaking === t.id}
              onClick={() => onQuiz({ id: t.id!, label: labelOf(t) })}
            >
              {quizMaking === t.id ? <Loader2 className="spin" size={16} /> : quizScores?.has(t.id) ? <small>{quizScores.get(t.id)}%</small> : <ListChecks size={16} />}
            </button>
          )}
          </div>
          {t.subitems?.length ? <Toc items={t.subitems} current={current} onGo={onGo} depth={depth + 1} {...more} /> : null}
        </div>
      ))}
    </>
  )
}

const MOST = 300
function BookSearch({ view, onGo }: { view: View | null; onGo: (cfi: string) => void }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<{ label: string; hits: SearchHit[] }[]>([])
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const run = useRef(0)
  const stop = () => run.current++
  useEffect(() => () => void stop(), [])
  const go = async () => {
    const query = q.trim()
    const mine = ++run.current
    setFound([])
    if (!view || !query) return setState('idle')
    setState('busy')
    let n = 0
    const color = getComputedStyle(view).getPropertyValue('--page-link').trim()
    try {
      for await (const step of view.search({ query, drawOptions: { color } })) {
        if (run.current !== mine) return
        if (step === 'done' || !('subitems' in step)) continue
        n += step.subitems.length
        setFound((f) => [...f, { label: step.label, hits: step.subitems }])
        if (n >= MOST) break
      }
    } catch (e) {
      console.warn('Searching the book', e)
    }
    if (run.current === mine) setState('done')
  }
  return (
    <>
      <form
        className="book-find"
        onSubmit={(e) => {
          e.preventDefault()
          void go()
        }}
      >
        <input autoFocus type="search" value={q} placeholder="Search in the book" aria-label="Search in the book" enterKeyHint="search" onChange={(e) => (setQ(e.target.value), e.target.value === '' && (stop(), view?.clearSearch(), setFound([]), setState('idle')))} />
      </form>
      {found.map((c, i) => (
        <section key={i}>
          {c.label && <h4>{c.label.trim()}</h4>}
          {c.hits.map((h) => (
            <button key={h.cfi} className="book-hit" onClick={() => onGo(h.cfi)}>
              {h.excerpt.pre}
              <mark>{h.excerpt.match}</mark>
              {h.excerpt.post}
            </button>
          ))}
        </section>
      ))}
      {state === 'busy' && (
        <p className="hint">
          <Loader2 className="spin" size={14} /> Searching…
        </p>
      )}
      {state === 'done' && !found.length && <p className="hint">Nothing found.</p>}
    </>
  )
}

function Choice<K extends string>({ label, value, options, onPick }: { label: string; value: K; options: [K, ReactNode][]; onPick: (k: K) => void }) {
  return (
    <div className="book-choice">
      <span>{label}</span>
      <div role="radiogroup" aria-label={label}>
        {options.map(([k, text]) => (
          <button key={k} type="button" role="radio" aria-checked={value === k} className={value === k ? 'on' : ''} data-choice={k} onClick={() => onPick(k)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

/** `rtl`: which way it's read, when that can be chosen (a comic) */
function LookPanel({ l, fixed, onSize, rtl, onRtl }: { l: Look; fixed: boolean; onSize: (by: 1 | -1) => void; rtl: boolean | null; onRtl: (rtl: boolean) => void }) {
  return (
    <div className="book-look" role="group" aria-label="Text and page">
      <Choice label="Page" value={l.page} options={[['auto', 'Auto'], ['light', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark']]} onPick={(page) => setLook({ page })} />
      <div className="book-choice">
        <span>{fixed ? 'Zoom' : 'Text size'}</span>
        <div>
          <button type="button" aria-label={fixed ? 'Zoom out' : 'Smaller text'} disabled={!fixed && l.size <= SIZES.min} onClick={() => onSize(-1)}>
            <Minus size={16} />
          </button>
          {!fixed && <output>{l.size}%</output>}
          <button type="button" aria-label={fixed ? 'Zoom in' : 'Larger text'} disabled={!fixed && l.size >= SIZES.max} onClick={() => onSize(1)}>
            <Plus size={16} />
          </button>
        </div>
      </div>
      {!fixed && (
        <>
          <Choice label="Reading" value={l.flow} options={[['pages', 'Pages'], ['scroll', 'Scroll']]} onPick={(flow) => setLook({ flow })} />
          {/* (always there, so it can be found: scrolling has one column, and picking two goes to pages) */}
          <Choice
            label="Columns"
            value={l.flow === 'scroll' ? 'one' : l.columns}
            options={[['one', 'One'], ['auto', 'Two if they fit']]}
            onPick={(columns) => setLook(columns === 'auto' ? { columns, flow: 'pages' } : { columns })}
          />
          <Choice label="Font" value={l.font} options={[['book', 'Book’s'], ['serif', 'Serif'], ['sans', 'Sans'], ['round', 'Round']]} onPick={(font) => setLook({ font })} />
          <Choice label="Lines" value={String(l.spacing)} options={[['1.3', 'Tight'], ['1.5', 'Normal'], ['1.8', 'Loose']]} onPick={(s) => setLook({ spacing: Number(s) })} />
          <Choice label="Margins" value={l.margin} options={[['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide']]} onPick={(margin) => setLook({ margin })} />
          <Choice label="Edges" value={l.justify ? 'even' : 'left'} options={[['even', 'Even'], ['left', 'Ragged']]} onPick={(v) => setLook({ justify: v === 'even' })} />
        </>
      )}
      {fixed && (
        <>
          <Choice label="Side by side" value={l.pages} options={[['auto', 'Auto'], ['one', 'One page'], ['two', 'Two']]} onPick={(pages) => setLook({ pages })} />
          <Choice label="Fit" value={l.fit} options={[['page', 'Whole page'], ['width', 'Width']]} onPick={(fit) => setLook({ fit })} />
          {rtl !== null && <Choice label="Read from" value={rtl ? 'rtl' : 'ltr'} options={[['ltr', 'Left'], ['rtl', 'Right (manga)']]} onPick={(d) => onRtl(d === 'rtl')} />}
        </>
      )}
      {(fixed || l.flow === 'pages') && <Choice label="Page turn" value={l.turn} options={[['slide', 'Slide'], ['flip', 'Flip'], ['none', 'None']]} onPick={(turn) => setLook({ turn })} />}
    </div>
  )
}
