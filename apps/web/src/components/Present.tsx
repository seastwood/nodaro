import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isSyncConfigured } from '../lib/settings'
import { useRemote } from '../lib/phoneRemote'
import { Smartphone, ChevronLeft, ChevronRight, Eraser, Maximize, MonitorOff, MousePointer2, NotebookText, PenLine, X } from 'lucide-react'
import { announce } from '../lib/announce'
import { registerPad, type PadAction } from '../lib/controller'
import { useFolderAccess } from '../lib/folderLock'
import { topLayer } from '../lib/layers'
import { closePresent, presenting } from '../lib/present'
import { noteSlides, type SlideHtml } from '../lib/printNote'
import { canOpenSpeakerWindow, openSpeakerWindow, type Point, type PresentCommand, type PresentState, type Tool } from '../lib/speaker'
import { useReadingOrder } from '../lib/readOrder'
import { withNote } from '../lib/readOrderExport'
import { useStore } from '../lib/store'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'
import { tap } from '../editor/nodeCommon'
import { PresentSlide } from './PresentSlide'
import { SpeakerView } from './SpeakerView'

/**
 * A note as slides, over the whole screen (lib/slides.ts says where one ends); a folder read in order: its
 * notes one after the other. Arrows, space, a clicker (it sends Page Up and Page Down), a tap or swipe, or a
 * game controller go through them. A red dot to point with, and a pen: what's drawn goes when you close it.
 * The speaker's own window (SpeakerView.tsx) has the notes, the next slide and the time: it's told what's on
 * (PresentState) and sends what to do (PresentCommand), and knows nothing else of this.
 */

type Slide = SlideHtml & { id: string; note: string }

export function Present({ onOpenNote }: { onOpenNote: (id: string) => void }) {
  const of = useStore(presenting, (s) => s.of)!
  const ws = useWorkspace()
  const access = useFolderAccess()
  const entries = useReadingOrder(of.kind === 'folder' ? of.id : null)
  const note = of.kind === 'note' ? ws.openNotes.find((n) => n.id === of.id && !n.trashedAt) : undefined
  const folder = of.kind === 'folder' ? ws.folders.find((f) => f.id === of.id && !f.trashedAt) : undefined
  const gone = note ? access.noteHidden(note) : !folder || access.lockedFolder(folder.id)
  const name = note?.title || folder?.name || 'Untitled'

  /** every slide, as HTML (null: still being made) */
  const [made, setMade] = useState<Slide[] | null>(null)
  // (a note deleted meanwhile, or in a part that was locked: not its slides)
  const slides = made && (of.kind === 'note' ? made : made.filter((s) => entries.some((e) => e.kind === 'note' && e.note.id === s.note)))
  const [place, setAt] = useState(0)
  const at = Math.max(0, Math.min((slides?.length ?? 1) - 1, place))
  const here = slides?.[at]?.id ?? ''
  const [tool, setTool] = useState<Tool>(null)
  const [dark, setDark] = useState(false)
  const [dot, setDot] = useState<Point | null>(null)
  /** what's drawn on each slide, in shares of the screen */
  const [ink, setInk] = useState<Record<string, Point[][]>>({})
  const [bar, setBar] = useState(true)
  const root = useRef<HTMLDivElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const count = slides?.length ?? 0

  // deleted, or locked again: nothing of it stays on the screen
  useEffect(() => {
    if (gone && ws.loaded) closePresent()
  }, [gone, ws.loaded])

  // as the notes are when it starts
  useEffect(() => {
    let off = false
    const notes = note ? [note] : entries.flatMap((e) => (e.kind === 'note' ? [e.note] : []))
    void (async () => {
      const all: Slide[] = []
      for (const n of notes) {
        const its = await withNote(n.id, (doc) => noteSlides(doc, n.title || 'Untitled')).catch((): SlideHtml[] => [{ html: '<p class="muted">This note couldn’t be shown.</p>', notes: '', layout: 'plain' }])
        all.push(...its.map((slide, i) => ({ ...slide, id: `${n.id}:${i}`, note: n.id })))
        if (off) return
        // (the first note's are there while the others come in)
        setMade([...all])
      }
      if (!notes.length) setMade([])
    })()
    return () => void (off = true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const go = (to: number) => {
    const next = Math.max(0, Math.min(count - 1, to))
    setDark(false)
    setAt(next)
  }
  useEffect(() => {
    if (count) announce(`Slide ${at + 1}. ${page.current?.textContent ?? ''}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, count > 0])

  /** the size of this window: the speaker's small copy of the slide is laid out just as large */
  const [screen, setScreen] = useState({ w: innerWidth, h: innerHeight })
  const [full, setFull] = useState(Boolean(document.fullscreenElement))
  useEffect(() => {
    const on = () => setScreen({ w: innerWidth, h: innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])

  // the speaker's window; it goes when this does
  const [speaker, setSpeaker] = useState<Window | null>(null)
  const speakerRef = useRef<Window | null>(null)
  /** a browser leaves the full screen when a window opens: that isn't the end of it */
  const opening = useRef(0)
  const started = useRef(Date.now())
  /** when this window was last turned to */
  const cameBack = useRef(0)
  useEffect(() => {
    const on = () => (cameBack.current = Date.now())
    window.addEventListener('focus', on)
    return () => window.removeEventListener('focus', on)
  }, [])
  const closeSpeaker = useCallback(() => {
    const w = speakerRef.current
    speakerRef.current = null
    setSpeaker(null)
    w?.close()
  }, [])
  const openSpeaker = () => {
    if (speakerRef.current && !speakerRef.current.closed) return speakerRef.current.focus()
    opening.current = Date.now()
    const opened = openSpeakerWindow(name)
    if (!opened) return showToast('Your browser blocked the window with your notes. Allow pop-ups for Nodaro, then try again.')
    const w = opened.window
    speakerRef.current = w
    void opened.ready.then(() => {
      if (speakerRef.current !== w || w.closed) return
      w.addEventListener('pagehide', () => speakerRef.current === w && closeSpeaker())
      w.addEventListener('keydown', (e) => latest.current.key(e) && e.preventDefault())
      setSpeaker(w)
    })
  }
  useEffect(() => {
    window.addEventListener('pagehide', closeSpeaker)
    return () => {
      window.removeEventListener('pagehide', closeSpeaker)
      closeSpeaker()
    }
  }, [closeSpeaker])
  const fullScreen = () => void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.catch(() => {})

  // the buttons go away while nothing moves
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined)
  const wake = () => {
    setBar(true)
    clearTimeout(idle.current)
    idle.current = setTimeout(() => setBar(false), 3000)
  }
  useEffect(() => {
    wake()
    return () => clearTimeout(idle.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // the screen stays on
  useEffect(() => {
    type Lock = { release: () => Promise<void> }
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Lock> } }).wakeLock
    let lock: Lock | null = null
    let off = false
    const take = () =>
      void wakeLock
        ?.request('screen')
        .then((l) => (off ? void l.release() : (lock = l)))
        .catch(() => {})
    take()
    const onVisible = () => document.visibilityState === 'visible' && take()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      off = true
      document.removeEventListener('visibilitychange', onVisible)
      void lock?.release().catch(() => {})
    }
  }, [])

  const send = (c: PresentCommand) => {
    if (c.do === 'go') go(c.to)
    else if (c.do === 'dark') setDark(c.on)
    else if (c.do === 'tool') (setTool(c.tool), setDot(null))
    else if (c.do === 'dot') setDot(c.at)
    else if (c.do === 'draw')
      setInk((all) => {
        const lines = all[here] ?? []
        return { ...all, [here]: c.start ? [...lines, [c.at]] : [...lines.slice(0, -1), [...(lines.at(-1) ?? []), c.at]] }
      })
    else if (c.do === 'wipe') setInk((all) => ({ ...all, [here]: [] }))
    else closePresent()
  }
  const lines = ink[here] ?? []
  const slide = slides?.[at] ?? null
  const state: PresentState = { name, at, count, slide, next: slides?.[at + 1] ?? null, screen, tool, dark, dot, ink: lines, started: started.current, full }
  const remote = useRemote(of.kind + ':' + of.id, state, slides, send)
  const [menu, setMenu] = useState(false)
  const undoInk = () => send({ do: 'wipe' })
  const choose = (t: Tool) => send({ do: 'tool', tool: tool === t ? null : t })
  /** what a key does; false: nothing here */
  const key = (e: KeyboardEvent): boolean => {
    if (remote.view && e.key !== 'Escape') return false
    if (e.ctrlKey || e.metaKey || e.altKey) return false
    // (the key may be from the speaker's window)
    const onButton = Boolean((e.target as Element | null)?.closest?.('.present button, .speaker button'))
    if ((e.key === ' ' || e.key === 'Enter') && onButton) return false
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n'].includes(e.key)) go(at + (e.key === ' ' && e.shiftKey ? -1 : 1))
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(e.key)) go(at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(count - 1)
    else if (e.key === 'b' || e.key === '.') setDark((d) => !d)
    else if (e.key === 'l') choose('dot')
    else if (e.key === 'd') choose('pen')
    else if (e.key === 'e') undoInk()
    else if (e.key === 's' && canOpenSpeakerWindow()) openSpeaker()
    // (only from this window: a browser fills the screen with the one the key was pressed in)
    else if (e.key === 'f' && e.view === window && !document.fullscreenElement) fullScreen()
    else if (e.key === 'Escape') closePresent()
    // (a clicker's "start" button: the page mustn't load again)
    else return e.key === 'F5'
    return true
  }
  const pad = (a: PadAction, held: boolean): boolean => {
    if (a === 'back') closePresent()
    else if (a === 'right' || a === 'next' || a === 'press') held || go(at + 1)
    else if (a === 'left' || a === 'previous') held || go(at - 1)
    else if (a === 'up' || a === 'down') page.current?.parentElement?.scrollBy({ top: a === 'down' ? 120 : -120 })
    else if (a === 'more') choose('dot')
    else return false
    return true
  }
  /** a controller's right stick moves the dot */
  const stick = (dx: number, dy: number) => {
    setTool('dot')
    setDot((d) => ({ x: Math.max(0, Math.min(1, (d?.x ?? 0.5) + (dx * 0.6) / innerWidth)), y: Math.max(0, Math.min(1, (d?.y ?? 0.5) + (dy * 0.6) / innerHeight)) }))
    return true
  }
  const latest = useRef({ key, pad, stick })
  latest.current = { key, pad, stick }
  useEffect(() => {
    root.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (!topLayer()?.matches('.present') || !latest.current.key(e)) return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    // Esc leaves full screen without the page hearing of the key: that's the end of it too
    // (not with the speaker's window open: the slides are moved to another screen first)
    let was = Boolean(document.fullscreenElement)
    const onFull = () => {
      setFull(Boolean(document.fullscreenElement))
      if (document.fullscreenElement) was = true
      else if (was && !speakerRef.current && Date.now() - opening.current > 2000) closePresent()
    }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('fullscreenchange', onFull)
    const stop = registerPad({ el: () => root.current, on: (a, held) => latest.current.pad(a, held), scroll: (dx, dy) => latest.current.stick(dx, dy) })
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('fullscreenchange', onFull)
      stop()
    }
  }, [])

  const where = (e: React.PointerEvent): Point => {
    const r = root.current!.getBoundingClientRect()
    const clamp = (n: number) => Math.max(0, Math.min(1, n))
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) }
  }
  const down = useRef<{ x: number; y: number; scrolled: number; drawing: boolean } | null>(null)
  /** the press began on the slide: the click a browser sends after a touch may land on a button that just came back */
  const offBar = useRef(false)
  const onDown = (e: React.PointerEvent) => {
    wake()
    offBar.current = !(e.target as HTMLElement).closest('.present-bar')
    // (a click on this window to come back from the speaker's: not one to go on)
    if (speakerRef.current && Date.now() - cameBack.current < 400) return
    if (e.button || (e.target as HTMLElement).closest('.present-bar, a, button, audio, video')) return
    down.current = { x: e.clientX, y: e.clientY, scrolled: page.current?.parentElement?.scrollTop ?? 0, drawing: tool === 'pen' }
    if (tool === 'dot') setDot(where(e))
    if (tool !== 'pen') return
    e.currentTarget.setPointerCapture(e.pointerId)
    send({ do: 'draw', at: where(e), start: true })
  }
  const onMove = (e: React.PointerEvent) => {
    wake()
    if (tool === 'dot') setDot(where(e))
    if (down.current?.drawing) send({ do: 'draw', at: where(e) })
  }
  const onUp = (e: React.PointerEvent) => {
    const from = down.current
    down.current = null
    if (!from || from.drawing) return
    const dx = e.clientX - from.x
    const dy = e.clientY - from.y
    // a swipe goes on or back; a tap goes on, on the left side back (pointing with a finger does neither)
    if (e.pointerType !== 'mouse' && tool === 'dot') return setDot(null)
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && e.pointerType !== 'mouse') return go(at + (dx < 0 ? 1 : -1))
    if (Math.hypot(dx, dy) > 10 || Math.abs((page.current?.parentElement?.scrollTop ?? 0) - from.scrolled) > 4) return
    if (dark) return setDark(false)
    go(at + (e.clientX < innerWidth * 0.25 ? -1 : 1))
  }

  if (gone) return null
  if (remote.view) return (
    <div className="present" ref={root} role="dialog" aria-modal="true" aria-label="Phone remote">
      <SpeakerView state={remote.view} send={remote.post} leave={closePresent} />
    </div>
  )
  return (
    <div
      ref={root}
      tabIndex={-1}
      className={`present${bar ? '' : ' still'}${tool ? ` with-${tool}` : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Presenting: ${name}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => (down.current = null)}
      onClickCapture={(e) => {
        if (!e.detail || !(e.target as HTMLElement).closest('.present-bar')) return
        if (offBar.current) e.stopPropagation()
        // (or space and Enter would press that button again)
        root.current?.focus()
      }}
      onClick={(e) => {
        const to = (e.target as HTMLElement).closest<HTMLElement>('[data-note]')?.dataset.note
        if (to) (closePresent(), onOpenNote(to))
      }}
    >
      {slide ? (
        <PresentSlide key={here} ref={page} slide={slide} ink={lines} dot={tool === 'dot' ? dot : null} tall={screen.h > screen.w} />
      ) : (
        <div className="present-slide">
          <p className="muted">{slides === null ? 'Getting the slides ready…' : 'There’s nothing here to show yet.'}</p>
        </div>
      )}
      {dark && <div className="present-dark" role="img" aria-label="The screen is dark" />}
      {(menu || remote.status) && (
        <div className="remote-menu" onPointerDown={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}>
          <div role="status">{remote.status || 'Phone remote'}</div>
          {remote.role ? <button onClick={remote.disconnect}>Disconnect</button> : <>
            <button onClick={() => { setMenu(false); remote.setRole('host') }}>Allow phone</button>
            <button onClick={() => { setMenu(false); remote.setRole('phone') }}>Join</button>
            <button onClick={() => { setMenu(false); remote.disconnect() }}>Cancel</button>
          </>}
        </div>
      )}
      <div className="present-bar" role="toolbar" aria-label="Presenting" onFocus={wake} onPointerDownCapture={() => (wake(), (offBar.current = false))}>
        <button className="icon" {...tap(() => go(at - 1))} disabled={at === 0} aria-label="Previous slide" title="Previous (←)">
          <ChevronLeft size={22} />
        </button>
        <span>
          {count ? at + 1 : 0} / {count}
        </span>
        <button className="icon" {...tap(() => go(at + 1))} disabled={at >= count - 1} aria-label="Next slide" title="Next (→, space or a clicker)">
          <ChevronRight size={22} />
        </button>
        <button className={`icon${tool === 'dot' ? ' on' : ''}`} {...tap(() => choose('dot'))} aria-pressed={tool === 'dot'} aria-label="Pointer" title="Red dot to point with (L)">
          <MousePointer2 size={19} />
        </button>
        <button className={`icon${tool === 'pen' ? ' on' : ''}`} {...tap(() => choose('pen'))} aria-pressed={tool === 'pen'} aria-label="Draw" title="Draw on the slide (D). It isn’t kept.">
          <PenLine size={19} />
        </button>
        {lines.length > 0 && (
          <button className="icon" {...tap(undoInk)} aria-label="Wipe the drawing" title="Wipe the drawing (E)">
            <Eraser size={19} />
          </button>
        )}
        <button className={`icon${dark ? ' on' : ''}`} {...tap(() => setDark(!dark))} aria-pressed={dark} aria-label="Dark screen" title="Dark screen (B)">
          <MonitorOff size={19} />
        </button>
        {isSyncConfigured() && (
          <button className={`icon${remote.role ? ' on' : ''}`} {...tap(() => setMenu(!menu))} aria-label="Phone remote" title="Phone remote">
            <Smartphone size={19} />
          </button>
        )}
        {canOpenSpeakerWindow() && (
          <button className={`icon${speaker ? ' on' : ''}`} {...tap(openSpeaker)} aria-label="Speaker notes" title="Your notes, the next slide and the time, in a window of their own (S)">
            <NotebookText size={19} />
          </button>
        )}
        {canOpenSpeakerWindow() && !full && document.fullscreenEnabled && (
          <button className="icon" {...tap(fullScreen)} aria-label="Full screen" title="Full screen (F)">
            <Maximize size={19} />
          </button>
        )}
        <button className="icon" {...tap(closePresent)} aria-label="Stop presenting" title="Stop (Esc)">
          <X size={20} />
        </button>
      </div>
      {speaker && createPortal(<SpeakerView state={state} send={send} />, speaker.document.body)}
    </div>
  )
}
