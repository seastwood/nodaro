import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUpRight, Bot, Check, ChevronDown, ChevronRight, Minus, Plus, Workflow, X } from 'lucide-react'
import { projectColumns, shownColumn } from '@nodaro/core'
import { closeBoard, openBoard, useProjectOf, type BoardTarget } from '../lib/board'
import { lastingKeys, refOf, useCards, wordsOf, type Card } from '../lib/boardCards'
import { CARD_STATES, cardColor, cardState } from '../lib/boardStates'
import { useCardEdits } from '../lib/cardEdits'
import { chainOf, flowOf, layoutFlow, type FlowNode, type FlowSizes } from '../lib/flow'
import { useFolderAccess } from '../lib/folderLock'
import { openItem } from '../lib/itemJump'
import { topLayer } from '../lib/layers'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { showToast } from '../lib/toast'
import { useWorkspace } from '../lib/workspace'
import { LinkedTodo, TodoDetails } from './TodoDetails'
import { ViewSwitch } from './ViewSwitch'

const DONE_KEY = 'flow-done'
const ZOOM_KEY = 'flow-zoom'
const ZOOMS = [0.4, 0.55, 0.7, 0.85, 1, 1.25]
/** around the boxes */
const EDGE = 20
/** the boxes' sizes: left to right, and top to bottom on a phone */
const WIDE: FlowSizes = { w: 224, h: 84, step: 64, gap: 16, down: false }
const NARROW: FlowSizes = { w: 160, h: 98, step: 46, gap: 14, down: true }

const narrow = '(max-width: 700px)'
const useNarrow = () =>
  useSyncExternalStore(
    (on) => {
      const m = matchMedia(narrow)
      m.addEventListener('change', on)
      return () => m.removeEventListener('change', on)
    },
    () => matchMedia(narrow).matches,
  )

const toDos = (n: number) => `${n} to-do${n === 1 ? '' : 's'}`
/** what you can do about one that holds others up */
const STUCK: Record<NonNullable<Card['stuck']>, (n: number) => string> = {
  todo: (n) => `Waits for you to finish it: ${toDos(n)} can’t start before that.`,
  question: (n) => `The AI needs your answer: ${toDos(n)} can’t start before that.`,
  dropped: (n) => `The AI dropped this, and ${toDos(n)} still wait${n === 1 ? 's' : ''} for it. Open it in its note to hand it over again or mark it done, or remove the link.`,
  loop: () => 'It waits for itself, by way of the others: remove one of the links between them.',
}

/**
 * A project's to-dos by what waits for what (lib/flow.ts): each goes past what it comes after, left to right (top to
 * bottom on a phone), in the board's colours. Tap one to light up everything before and after it. Drag from the dot of
 * one to another to say what comes after it; tap a line to remove it (both also in the details, for the keyboard).
 * Beside it: what to do first, as others wait for it, and the to-dos without links.
 */
export function Flow({ target, onOpenNote }: { target: BoardTarget; onOpenNote: (noteId: string, find?: string) => void }) {
  const ws = useWorkspace()
  const access = useFolderAccess()
  /** only what's related to this one: finished ones too, as what it came from mostly is */
  const related = target.related ?? null
  const noteId = 'noteId' in target ? target.noteId : null
  const folderId = 'folderId' in target ? target.folderId : null
  const note = noteId ? ws.allNotes.find((n) => n.id === noteId) : null
  const inFolder = noteId ? note?.folderId : folderId
  const project = useProjectOf(inFolder)
  const cols = useMemo(() => projectColumns(project?.project), [project])
  const locked = access.lockedFolder(inFolder)
  useEffect(() => void (locked && closeBoard()), [locked])

  const [withDone, setWithDone] = useState(() => Boolean(related) || safeLocalGet(DONE_KEY, false))
  const [zoom, setZoom] = useState(() => {
    const z = safeLocalGet<number>(ZOOM_KEY, 1)
    return typeof z === 'number' && z >= ZOOMS[0] && z <= ZOOMS[ZOOMS.length - 1] ? z : 1
  })
  const [selected, setSelected] = useState<string | null>(null)
  /** the line that was tapped, as "from>to" */
  const [line, setLine] = useState<string | null>(null)
  const [looseOpen, setLooseOpen] = useState(true)
  const [drag, setDrag] = useState<{ from: string; x: number; y: number; over: string | null } | null>(null)
  const press = useRef<{ from: string; dot: Element; x: number; y: number; id: number; moving: boolean } | null>(null)
  const close = useRef<HTMLButtonElement>(null)
  const chart = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)

  const query = `${related ? `note=${noteId}&related=${related}` : noteId ? `note=${noteId}` : `folders=${folderId}`}&links=1&unlocked=${encodeURIComponent(access.unlockedIds.join(','))}`
  const { data, setData, error, load, outdate } = useCards(query, 'the flow', () => Boolean(press.current))
  useEffect(() => (setSelected(null), setLine(null)), [query])
  const keys = useMemo(() => lastingKeys(data?.cards ?? []), [data])
  const { card, addAfter, removeAfter, markDone, openInNote } = useCardEdits({ cards: data?.cards, keys, selected, setSelected, setData, load, outdate, onOpenNote })

  const sizes = useNarrow() ? NARROW : WIDE
  const flow = useMemo(() => flowOf(data?.cards ?? [], keys, withDone), [data, keys, withDone])
  const layout = useMemo(() => layoutFlow(flow.nodes.map((n) => n.key), flow.edges, sizes), [flow, sizes])
  const nodes = useMemo(() => new Map([...flow.nodes, ...flow.loose].map((n) => [n.key, n])), [flow])
  const chosen = selected ? (nodes.get(selected) ?? null) : null
  const chain = useMemo(() => (chosen ? chainOf(chosen.key, flow.edges) : null), [chosen, flow])
  /** what really waits for it, not only came from it */
  const waiting = useMemo(() => flow.edges.filter((e) => !e.made), [flow])
  const lit = (key: string) => !chain || chain.before.has(key) || chain.after.has(key)
  /** what to do first: the ones that hold up the most on top */
  const first = useMemo(() => (data?.cards ?? []).filter((c) => c.stuck).sort((a, b) => (b.holds ?? 0) - (a.holds ?? 0)), [data])

  const latest = useRef({ selected, line, nodes, cards: data?.cards })
  latest.current = { selected, line, nodes, cards: data?.cards }
  useEffect(() => {
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !topLayer()?.matches('.board')) return
      e.stopPropagation()
      if (press.current) {
        press.current = null
        setDrag(null)
      } else if (latest.current.line) setLine(null)
      else if (latest.current.nodes.has(latest.current.selected ?? '')) setSelected(null)
      else closeBoard()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // --- zoom: the middle of what's in view stays there ---
  const middle = useRef<{ x: number; y: number } | null>(null)
  const zoomTo = (z: number) => {
    const el = chart.current
    if (el) middle.current = { x: (el.scrollLeft + el.clientWidth / 2) / zoom, y: (el.scrollTop + el.clientHeight / 2) / zoom }
    setZoom(z)
    safeLocalSet(ZOOM_KEY, z)
  }
  useLayoutEffect(() => {
    const [el, m] = [chart.current, middle.current]
    middle.current = null
    if (el && m) el.scrollTo(m.x * zoom - el.clientWidth / 2, m.y * zoom - el.clientHeight / 2)
  }, [zoom])
  const [full, tall] = [layout.width + 2 * EDGE, layout.height + 2 * EDGE]
  const fit = () => {
    const el = chart.current
    if (el) zoomTo(Math.max(ZOOMS[0], Math.min(1, (el.clientWidth - 2) / full, (el.clientHeight - 2) / tall)))
  }
  const smaller = [...ZOOMS].reverse().find((z) => z < zoom - 0.01)
  const larger = ZOOMS.find((z) => z > zoom + 0.01)

  /** choose one, bring it into view and go on from there (the details it was chosen from close) */
  const goTo = (key: string) => {
    setLine(null)
    setSelected(key)
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    requestAnimationFrame(() => {
      const el = root.current?.querySelector(`[data-flow="${CSS.escape(key)}"]`)
      el?.querySelector('button')?.focus({ preventScroll: true })
      el?.scrollIntoView({ block: 'center', inline: 'center', behavior: still ? 'auto' : 'smooth' })
    })
  }
  // opened from one: it's in view, and marked
  const shownFor = useRef(false)
  const hereKey = related ? [...nodes.values()].find((n) => refIn(n) === related)?.key : undefined
  useEffect(() => {
    if (shownFor.current || !hereKey) return
    shownFor.current = true
    root.current?.querySelector(`[data-flow="${CSS.escape(hereKey)}"]`)?.scrollIntoView({ block: 'center', inline: 'center' })
  }, [hereKey])
  const toggle = (key: string) => {
    setLine(null)
    setSelected((was) => (was === key ? null : key))
  }

  // --- links ---
  const link = async (from: string, to: string) => {
    const [a, b] = [latest.current.nodes.get(from)?.card, latest.current.nodes.get(to)?.card]
    if (!a || from === to) return
    if (!b) return showToast('That one is in another note or folder: open it there, or see the flow of the whole project')
    if (finished(a) || finished(b)) return showToast('One of them is finished, so there’s nothing to wait for')
    if (b.after?.some((x) => x.ref === refOf(a))) return showToast('It already comes after that one')
    if (await addAfter(b, a)) showToast(`“${short(b)}” now comes after “${short(a)}”`)
  }
  const unlink = async (to: Card, ref: string) => {
    setLine(null)
    const toRef = refOf(to)
    if (!(await removeAfter(to, ref))) return
    showToast('Link removed', () => {
      const find = (r: string | null) => latest.current.cards?.find((c) => r && refOf(c) === r)
      const [a, b] = [find(ref), find(toRef)]
      if (a && b) void addAfter(b, a)
      else showToast('Couldn’t put it back from here: add it again in the to-do’s details')
    })
  }
  const linkRef = useRef(link)
  linkRef.current = link
  const down = (e: React.PointerEvent, from: string) => {
    if (e.button !== 0) return
    e.preventDefault() // (no text selected on the way)
    press.current = { from, dot: e.currentTarget, x: e.clientX, y: e.clientY, id: e.pointerId, moving: false }
  }
  useEffect(() => {
    const overAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-flow]')?.dataset.flow ?? null
    // held at the edge of the chart: what's past it comes into view
    const pull = { left: 0, top: 0 }
    const side = (at: number, from: number, to: number) => (at < from + 30 ? -12 : at > to - 30 ? 12 : 0)
    const scroll = setInterval(() => press.current?.moving && (pull.left || pull.top) && chart.current?.scrollBy(pull), 16)
    const onMove = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      if (!p.moving && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return
      p.moving = true
      const b = chart.current?.getBoundingClientRect()
      const inside = b && e.clientX > b.left && e.clientX < b.right && e.clientY > b.top && e.clientY < b.bottom
      pull.left = inside ? side(e.clientX, b.left, b.right) : 0
      pull.top = inside ? side(e.clientY, b.top, b.bottom) : 0
      const over = overAt(e.clientX, e.clientY)
      setDrag({ from: p.from, x: e.clientX, y: e.clientY, over: over === p.from ? null : over })
    }
    const end = (e: PointerEvent) => {
      const p = press.current
      if (!p || e.pointerId !== p.id) return
      press.current = null
      pull.left = pull.top = 0
      setDrag(null)
      if (!p.moving) {
        if (e.type === 'pointerup') showToast('Drag from this dot to the to-do that comes after it')
        return
      }
      const to = e.type === 'pointerup' ? overAt(e.clientX, e.clientY) : null
      if (to) void linkRef.current(p.from, to)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      clearInterval(scroll)
      press.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [])
  const dotAt = drag && press.current?.dot.getBoundingClientRect()

  const folder = (id: string | null | undefined) => (id ? ws.folders.find((f) => f.id === id) : undefined)
  const here = folder(folderId)
  const name = related ? 'Related to-dos' : noteId ? note?.title || 'Untitled' : (here?.name ?? 'Folder')
  const wider = folder(noteId ? note?.folderId : here?.parentId)
  const up = useProjectOf(wider?.id) ? wider : null
  const color = (c: Card) => ({ '--state': c.stuck ? CARD_STATES.needs.color : cardColor(c, shownColumn(c.column, cols)) }) as React.CSSProperties
  const label = (c: Card) => {
    if (c.stuck === 'todo') return CARD_STATES.needs.label
    if (c.stuck === 'loop') return 'Goes in a circle'
    const state = cardState(c)
    return state ? CARD_STATES[state].label : (cols.find((x) => x.id === shownColumn(c.column, cols))?.name ?? 'To do')
  }
  const names = (ks: string[]) => ks.map((k) => nodes.get(k)?.text.replace(/\s+/g, ' ') || 'a to-do in a locked note').join(', ')
  /** for a screen reader: how it's going, and its place in the flow */
  const says = (n: FlowNode) => {
    const [before, after] = [waiting.filter((e) => e.to === n.key).map((e) => e.from), waiting.filter((e) => e.from === n.key).map((e) => e.to)]
    const [from, made] = [flow.edges.filter((e) => e.made && e.to === n.key).map((e) => e.from), flow.edges.filter((e) => e.made && e.from === n.key).map((e) => e.to)]
    const c = n.card
    return [c ? wordsOf(c) : textOf(n), c ? label(c) : whereIs(n), before.length && `Comes after: ${names(before)}`, after.length && `Before: ${names(after)}`, from.length && `Made from: ${names(from)}`, made.length && `Made from it: ${names(made)}`, c?.holds && `Holds up ${toDos(c.holds)}`].filter(Boolean).join(' · ')
  }
  /** where one is that isn't a card here */
  const whereIs = (n: FlowNode) => (n.note ? 'Note' : n.text ? ws.allNotes.find((x) => x.id === n.key.split(':')[0])?.title || 'In another note' : 'In a locked note')
  const openElsewhere = (ref: string) => {
    const [note, id] = ref.split(':')
    closeBoard()
    if (id) void openItem(note, id, { open: onOpenNote })
    else onOpenNote(note)
  }
  const dot = (key: string) => <span className="flow-dot" aria-hidden title="Drag to the to-do that comes after this one" onPointerDown={(e) => down(e, key)} />
  const marks = (key: string) => `${selected === key ? ' on' : ''}${drag?.over === key ? ' over' : ''}`

  /** what comes right after the open one */
  const next = card && chosen ? waiting.filter((e) => e.from === chosen.key).flatMap((e) => nodes.get(e.to) ?? []) : []
  const made = chosen ? [...nodes.values()].filter((n) => n !== chosen && n.card?.from?.ref === refIn(chosen)) : []
  const source = card?.from
  const sourceNode = source && [...nodes.values()].find((n) => refIn(n) === source.ref)
  const holdsHere = card && chosen ? [...chainOf(chosen.key, waiting).after].filter((k) => k !== chosen?.key && nodes.get(k)?.card?.column !== 'done').length : 0
  const elsewhere = Math.max(0, (card?.holds ?? 0) - holdsHere)
  const tapped = line === null ? -1 : flow.edges.findIndex((e) => !e.made && `${e.from}>${e.to}` === line)

  const madeList = made.length > 0 && (
    <>
      <h4>Made from it</h4>
      <ul>
        {made.map((n) => (
          <li key={n.key} className={n.card?.column === 'done' ? 'done' : ''}>
            <LinkedTodo text={n.text} go={() => goTo(n.key)} />
          </li>
        ))}
      </ul>
    </>
  )

  return (
    <div className="board flow" ref={root} role="dialog" aria-modal="true" aria-label={`Flow: ${name}`}>
      <header className="board-head">
        <Workflow size={20} aria-hidden />
        <h2>{name}</h2>
        {!related && <ViewSwitch target={target} view="flow" folderId={inFolder} />}
        {related && project && (
          <button className="board-up" onClick={() => openBoard({ folderId: project.id }, 'flow')} title={`The flow of everything in “${project.name}”`}>
            All of {project.name}
          </button>
        )}
        {up && !related && (
          <button className="board-up" onClick={() => openBoard({ folderId: up.id }, 'flow')} title={`The flow of everything in “${up.name}”`}>
            All of {up.name}
          </button>
        )}
        <button ref={close} className="icon" onClick={closeBoard} aria-label="Close the flow">
          <X size={20} />
        </button>
      </header>
      <div className="tl-tools">
        <button className={`tl-tool${withDone ? ' on' : ''}`} aria-pressed={withDone} onClick={() => (setWithDone(!withDone), related || safeLocalSet(DONE_KEY, !withDone))}>
          Finished
        </button>
        {flow.nodes.length > 0 && (
          <>
            <button className="tl-tool" onClick={fit}>
              Fit
            </button>
            <button className="icon" disabled={!smaller} onClick={() => smaller && zoomTo(smaller)} aria-label="Zoom out">
              <Minus size={17} />
            </button>
            <button className="icon" disabled={!larger} onClick={() => larger && zoomTo(larger)} aria-label="Zoom in">
              <Plus size={17} />
            </button>
          </>
        )}
      </div>
      {error && <p className="board-hint">{error}</p>}
      {flow.edges.some((e) => e.made) && (
        <p className="flow-key">
          <span>
            <i className="made" aria-hidden /> made from it
          </span>
          {waiting.length > 0 && (
            <span>
              <i aria-hidden /> comes after it
            </span>
          )}
        </p>
      )}
      {data && related && !flow.nodes.length && <p className="board-hint">{withDone ? 'No other to-do is related to this one any more.' : 'Everything related to it is finished. Tap Finished to see it.'}</p>}
      {data && !related && !flow.nodes.length && (
        <p className="board-hint">
          {flow.loose.length > 1
            ? `${flow.loose.some((n) => n.card?.holds) ? 'None of these wait for each other, but some hold up to-dos in other notes.' : 'Nothing waits for anything here yet.'} Drag from the dot of one to-do to the one that comes after it, or choose one and add what it comes after.`
            : flow.loose.length
              ? 'There’s only one open to-do here, so nothing to link it to yet.'
              : `No open to-dos here${noteId ? '' : ' yet'}. Add one in ${noteId ? 'the note' : 'a note'} (type [ ] and a space). Encrypted notes aren’t in the flow.`}
        </p>
      )}
      <div className={`tl-body${flow.nodes.length ? '' : ' flow-none'}`}>
        {flow.nodes.length > 0 && (
          <div className="flow-chart" ref={chart} data-scroll-x>
            <div className="flow-size" style={{ width: full * zoom, height: tall * zoom }}>
              <div className={`flow-sheet${chain ? ' chosen' : ''}`} style={{ width: full, height: tall, transform: `scale(${zoom})` }}>
                <svg className="flow-lines" width={full} height={tall} aria-hidden>
                  <g transform={`translate(${EDGE} ${EDGE})`}>
                    {flow.edges.map((e, i) => {
                      const key = `${e.from}>${e.to}`
                      const on = chain && ((chain.before.has(e.from) && chain.before.has(e.to)) || (chain.after.has(e.from) && chain.after.has(e.to)))
                      return (
                        <g key={key} className={`${e.made ? 'made' : e.done ? 'done' : ''}${on ? ' lit' : ''}${line === key ? ' on' : ''}`} onClick={e.made ? undefined : () => setLine(line === key ? null : key)}>
                          <path className="hit" d={layout.lines[i].d} />
                          <path className="line" d={layout.lines[i].d} />
                          <path className="tip" d={layout.lines[i].tip} />
                        </g>
                      )
                    })}
                  </g>
                </svg>
                <ul>
                  {layout.order.map((key) => {
                    const n = nodes.get(key)!
                    const p = layout.at.get(key)!
                    const c = n.card
                    return (
                      <li
                        key={key}
                        data-flow={key}
                        className={`flow-node${c ? '' : ' away'}${c?.stuck ? ' stuck' : ''}${c && finished(c) ? ' done' : ''}${lit(key) ? '' : ' dim'}${key === hereKey ? ' here' : ''}${marks(key)}`}
                        style={{ left: p.x + EDGE, top: p.y + EDGE, width: sizes.w, height: sizes.h, ...(c ? color(c) : {}) }}
                      >
                        <button onClick={() => toggle(key)} aria-expanded={selected === key} aria-label={says(n)} title={n.text || undefined}>
                          <span className="tl-words">{textOf(n)}</span>
                          <span className="flow-meta">
                            {c && <span className="board-dot" aria-hidden />}
                            {c?.ai && <Bot size={13} aria-hidden />}
                            <span className="flow-label">{c ? label(c) : whereIs(n)}</span>
                            {Boolean(c?.holds) && <span className="flow-holds">holds up {c!.holds}</span>}
                          </span>
                        </button>
                        {c && !finished(c) && dot(key)}
                      </li>
                    )
                  })}
                </ul>
                {tapped >= 0 && nodes.get(flow.edges[tapped].to)?.card && (
                  <button className="flow-cut" style={{ left: layout.lines[tapped].mid.x + EDGE, top: layout.lines[tapped].mid.y + EDGE }} onClick={() => void unlink(nodes.get(flow.edges[tapped].to)!.card!, refIn(nodes.get(flow.edges[tapped].from)!))}>
                    <X size={15} aria-hidden /> Remove link
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {data && (chosen || first.length > 0 || flow.loose.length > 0) && (
          <aside className="tl-side">
            {chosen && card && (
              <TodoDetails
                key={selected}
                card={card}
                cards={data.cards}
                style={color(card)}
                about={card.stuck ? STUCK[card.stuck](card.holds ?? 0) : null}
                onClose={() => setSelected(null)}
                onAfter={(o) => void addAfter(card, o)}
                onRemove={(ref) => void unlink(card, ref)}
                onShow={(ref) => {
                  const there = [...nodes.values()].find((n) => refIn(n) === ref)
                  return there ? () => goTo(there.key) : null
                }}
                onOpenInNote={() => openInNote(card)}
              >
                {source && (
                  <>
                    <h4>Made from</h4>
                    <ul>
                      <li className={source.done ? 'done' : ''}>
                        <LinkedTodo text={source.text || (source.note ? 'A locked note' : '')} go={sourceNode ? () => goTo(sourceNode.key) : source.text ? () => openElsewhere(source.ref) : null} />
                      </li>
                    </ul>
                  </>
                )}
                {madeList}
                {(next.length > 0 || elsewhere > 0) && (
                  <>
                    <h4>{finished(card) ? 'After it' : 'Waiting for it'}</h4>
                    <ul>
                      {next.map((n) => (
                        <li key={n.key} className={n.card?.column === 'done' ? 'done' : ''}>
                          <LinkedTodo text={n.text} go={() => goTo(n.key)} />
                        </li>
                      ))}
                    </ul>
                    {elsewhere > 0 && <p className="tl-note">{next.length ? `And ${elsewhere} more` : toDos(elsewhere)} in other notes.</p>}
                  </>
                )}
                {!card.ai && !card.step && card.column !== 'done' && (
                  <button className="bcard-open flow-finish" onClick={() => void markDone(card).then((ok) => ok && setSelected((was) => (was === chosen.key ? null : was)))}>
                    <Check size={15} aria-hidden /> Mark done
                  </button>
                )}
              </TodoDetails>
            )}
            {chosen && !chosen.card && (
              <section className="tl-details" aria-label={chosen.note ? 'A note' : 'A to-do from elsewhere'}>
                <header>
                  <p>{textOf(chosen)}</p>
                  <button className="icon" onClick={() => setSelected(null)} aria-label="Close the details">
                    <X size={18} />
                  </button>
                </header>
                <p className="tl-note">
                  {chosen.note ? 'To-dos here were made from this note.' : `${chosen.text ? `From “${whereIs(chosen)}”.` : 'It’s in a locked note.'}${waiting.some((e) => e.from === chosen.key) ? ' To-dos here wait for it.' : ''}`}
                </p>
                {madeList}
                {chosen.text && (
                  <button className="bcard-open" onClick={() => openElsewhere(chosen.key)}>
                    Open in note <ArrowUpRight size={15} aria-hidden />
                  </button>
                )}
              </section>
            )}
            {first.length > 0 && (
              <section aria-label="Do these first">
                <h3 className="flow-first">
                  Do these first <span className="tl-count">others wait for them</span>
                </h3>
                <ul>
                  {first.map((c) => (
                    <li key={keys.get(c)} style={color(c)}>
                      <button className={`tl-undated${selected === keys.get(c) ? ' on' : ''}`} onClick={() => goTo(keys.get(c)!)}>
                        <span className="board-dot" aria-hidden />
                        <span className="flow-side">
                          <span className="tl-words">{wordsOf(c)}</span>
                          <small>{label(c)}</small>
                        </span>
                        <span className="flow-holds">holds up {c.holds}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {flow.loose.length > 0 && (
              <section aria-label="Without links">
                <h3>
                  <button onClick={() => setLooseOpen(!looseOpen)} aria-expanded={looseOpen}>
                    {looseOpen ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                    Without links <span className="tl-count">{flow.loose.length}</span>
                  </button>
                </h3>
                {looseOpen && (
                  <ul>
                    {flow.loose.map(({ key, card: c }) => (
                      <li key={key} data-flow={key} className={`flow-loose${marks(key)}`} style={color(c!)}>
                        <button className={`tl-undated${selected === key ? ' on' : ''}`} onClick={() => toggle(key)} aria-expanded={selected === key}>
                          <span className="board-dot" aria-hidden />
                          <span className="flow-side">
                            <span className="tl-words">{wordsOf(c!)}</span>
                            {(c!.stuck || cardState(c!) || c!.column !== 'todo') && <small>{label(c!)}</small>}
                          </span>
                          {Boolean(c!.holds) && <span className="flow-holds">holds up {c!.holds}</span>}
                        </button>
                        {!finished(c!) && dot(key)}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </aside>
        )}
      </div>
      {drag && dotAt && (
        <svg className="flow-drag" aria-hidden>
          <path d={`M${dotAt.x + dotAt.width / 2} ${dotAt.y + dotAt.height / 2}L${drag.x} ${drag.y}`} />
          <circle cx={drag.x} cy={drag.y} r={5} />
        </svg>
      )}
    </div>
  )
}

/** (one an AI dropped isn't, while others wait for it) */
const finished = (c: Card) => c.column === 'done' && !c.stuck
const short = (c: Card) => ((w) => (w.length > 40 ? `${w.slice(0, 39).trimEnd()}…` : w))(wordsOf(c))
const textOf = (n: FlowNode) => (n.card ? wordsOf(n.card) : n.text || (n.note ? 'A locked note' : 'A to-do in a locked note'))
/** how links name it (one from elsewhere has that as its key) */
const refIn = (n: FlowNode) => (n.card ? refOf(n.card)! : n.key)
