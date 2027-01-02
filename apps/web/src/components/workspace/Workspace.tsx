import './panel.css'
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useEdgeSwipeClose } from './edgeSwipe'
import { Bot, Columns2, ListOrdered, FileCode, FileDiff, FolderTree, GitBranch, Laptop, ListChecks, ListTodo, Loader2, Pencil, Play, Zap, Lock, LogIn, Maximize2, Minimize2, MoreHorizontal, NotebookText, Plus, SquareTerminal, X } from 'lucide-react'
import { api } from '../../lib/api'
import { Setup, usable, type WorkspaceCheck } from './Setup'
import { useMedia } from '../../lib/media'
import { safeLocalGet, safeLocalSet, useStore } from '../../lib/store'
import { useWorkspace } from '../../lib/workspace'
import { RUN_TAB, addDirs, aiName, lock, unlockState, wapi, type Project, type Session } from '../../lib/workspaceApi'
import { TermSession, type TermHandle } from './TermSession'
import { FileTree } from './FileTree'
import { DiffTab, GitPanel } from './GitPanel'
import { NotesPanel } from './NotesPanel'
import { PreviewTab } from './PreviewTab'
import { AutomationsPanel } from './AutomationsPanel'
import { JobsTab } from './JobsTab'
import { openItem } from '../../lib/itemJump'
import { useAiQueue, waitingOnYou } from '../../lib/aiQueue'
import { Machines } from './Machines'
import { type ClaudeHere } from './ClaudeSignIn'
import { takeComputers, takeWatch, type WatchRequest } from '../../lib/terminal'
import { useProjectWork, useRunningAutomations, workLabel } from '../../lib/jobs'
import { useLive } from '../../lib/useLive'
import type { WsPlace, WsSide } from '../../lib/workspaceLayout'

import { DockResizer, SideResizer, SideToggle } from './Resizers'
import { NewProject, ProjectWarnings, ProjectWhere, type MachineBrief } from './NewProject'
import { RepoPicker } from './ProjectRepos'
import { WorkspaceError } from './WorkspaceError'
import { Unlock } from './Unlock'

const CodeTab = lazy(() => import('./CodeTab').then((m) => ({ default: m.CodeTab })))

/**
 * The workspace: a project's code, terminals and notes in one place
 * ==================================================================
 *
 * Projects (server: projects.ts) pair a folder of code on the server with a
 * folder of notes. Here: the files (open, edit, find), terminal tabs that are
 * tmux sessions on the server (they keep running when this closes), git's
 * changes, and the project's notes. "To Claude" (or Codex) anywhere types a reference
 * (@path, @path#L3-9, a note) into the terminal running that AI. The Preview
 * tab runs the project and shows it beside its code (PreviewTab.tsx).
 *
 * On a computer or iPad the side panel and the tabs sit side by side; on a
 * phone one at a time, chosen at the bottom. It all works through the
 * terminal on the server, so it opens with the terminal's password.
 */

/** repo: the file is in one of the project's other repositories (none: the main one) */
type Tab = { id: string; kind: 'term'; session: string; label: string } | { id: string; kind: 'code'; path: string; repo?: string; dirty?: boolean } | { id: string; kind: 'diff'; path: string; repo?: string } | { id: string; kind: 'preview' }
type Side = 'files' | 'git' | 'notes' | 'auto' | 'jobs'
/** one of your own AI agents (Ollama) that Claude Code can run on */
type Engine = { id: string; name: string; model: string; command: string }
type PhoneView = Side | 'tabs'

const LAST = 'nodaro.workspaceProject'
/** big screens: the side panel (Files, Git, Notes, Auto) shown or hidden */
const SIDE_OPEN_KEY = 'nodaro.workspaceSideOpen'
const TABS = 'nodaro.workspaceTabs'
/** the tabs open in each project, kept so they come back (a terminal tab reattaches to its tmux session) */
type SavedTabs = { tabsBy: Record<string, Tab[]>; activeBy: Record<string, string | null>; splitBy?: Record<string, string[]> }
function savedTabs(): SavedTabs {
  try {
    const v = JSON.parse(localStorage.getItem(TABS) ?? 'null') as SavedTabs | null
    if (v?.tabsBy) return v
  } catch {
    /* none */
  }
  return { tabsBy: {}, activeBy: {} }
}
/** a tab dragged over the tabs' area: the pane it would go beside, and on which side */
type DropAt = { target: string; after: boolean; box: { left: number; top: number; width: number; height: number } }
const TAB_MIME = 'application/x-nodaro-tab'
const uid = () => Math.random().toString(36).slice(2, 10)
const base = (p: string) => p.split('/').pop() || p

type Props = {
  hidden: boolean
  /** being pulled in with a finger (phones): drawn, but not open yet */
  coming?: boolean
  /** beside the notes (big screens), not over them */
  docked?: boolean
  /** big screens: put it beside the notes, or back over them */
  onDock?: (docked: boolean) => void
  /** docked: at which side of the notes (lib/workspaceLayout) */
  place?: WsPlace
  /** the side panel (Files, Git…): which side of the terminal tabs */
  side?: WsSide
  onClose: () => void
  onOpenNote: (id: string, find?: string) => void
}

export function Workspace({ hidden, coming = false, docked = false, onDock, place = 'right', side: sidePlace = 'left', onClose, onOpenNote }: Props) {
  const token = useStore(unlockState, (s) => s.token)
  const phone = useMedia('(max-width: 899px)')
  const overlayClass = `ws-overlay${phone ? ' ws-phone' : ` ws-side-${sidePlace}`}${docked ? ` ws-docked ws-at-${place}` : ''}`
  /** the top bar's buttons on the right: beside/over the notes, and close */
  const topEnd = (
    <>
      {onDock && (
        <button className="icon" onClick={() => onDock(!docked)} aria-label={docked ? 'Over the notes' : 'Beside the notes'} title={docked ? 'Full screen (over the notes)' : 'Side by side with your notes'}>
          {docked ? <Maximize2 size={17} /> : <Columns2 size={17} />}
        </button>
      )}
      <button className="icon" onClick={onClose} aria-label="Close the workspace" title="Close (terminal sessions keep running on the server; Ctrl+` opens it again)">
        <X size={19} />
      </button>
    </>
  )
  const touch = useMedia('(pointer: coarse)')
  // swipe right from the left edge: the workspace slides away to the notes
  useEdgeSwipeClose(!hidden && !docked, onClose)
  const ws = useWorkspace()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [info, setInfo] = useState<{ home: string; dirs: string[]; tmux: boolean; user: string | null; engines: Engine[]; machines: MachineBrief[]; claude: ClaudeHere | null; codex?: ClaudeHere | null } | null>(null)
  const [machinesOpen, setMachinesOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [current, setCurrent] = useState<string | null>(() => localStorage.getItem(LAST))
  const [tabsBy, setTabsBy] = useState<Record<string, Tab[]>>(() => savedTabs().tabsBy)
  const [activeBy, setActiveBy] = useState<Record<string, string | null>>(() => savedTabs().activeBy)
  /** split view: the tabs shown side by side in each project (two or more; otherwise just the active one) */
  const [splitBy, setSplitBy] = useState<Record<string, string[]>>(() => savedTabs().splitBy ?? {})
  const [dragTab, setDragTab] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<DropAt | null>(null)
  const [bodyEl, bodyRef] = useState<HTMLDivElement | null>(null)
  /** the tabs' area is wider than tall: split panes go side by side */
  const [bodyWide, setBodyWide] = useState(true)
  useEffect(() => {
    const el = bodyEl
    if (!el) return
    const ro = new ResizeObserver(() => setBodyWide(el.clientWidth >= el.clientHeight * 1.2))
    ro.observe(el)
    return () => ro.disconnect()
  }, [bodyEl])
  useEffect(() => {
    try {
      const clean = Object.fromEntries(Object.entries(tabsBy).map(([k, list]) => [k, list.map((t) => (t.kind === 'code' ? { ...t, dirty: false } : t))]))
      localStorage.setItem(TABS, JSON.stringify({ tabsBy: clean, activeBy, splitBy }))
    } catch {
      /* private mode */
    }
  }, [tabsBy, activeBy, splitBy])
  const [side, setSideOnly] = useState<Side>('files')
  /** big screens: hide the side panel to give the tabs all the room */
  const [sideOpen, setSideOpenState] = useState(() => safeLocalGet<{ v: boolean }>(SIDE_OPEN_KEY, { v: true }).v)
  const [expanded, setExpanded] = useState(false)
  const fullPanel = !phone && sideOpen && expanded
  const expandLabel = fullPanel ? 'Restore split view' : 'Expand panel'
  const setSideOpen = (v: boolean) => (setExpanded(false), setSideOpenState(v), safeLocalSet(SIDE_OPEN_KEY, { v }), setTimeout(() => window.dispatchEvent(new Event('resize'))))
  /** picking a side tab (Auto, after a run…) shows the side panel again */
  const setSide = (s: Side) => (setSideOnly(s), sideOpen || setSideOpen(true))
  const [view, setView] = useState<PhoneView>('files')
  const [newOpen, setNewOpen] = useState(false)
  /** the project being edited (name, computer, folder, notes) */
  const [editing, setEditing] = useState<Project | null>(null)
  const [menu, setMenu] = useState<'project' | 'plus' | null>(null)
  // the workspace stays mounted while it's away: a menu left open mustn't greet you next time
  useEffect(() => setMenu(null), [hidden])
  // a tap anywhere outside the menu (and its button) closes it, as does Escape
  useEffect(() => {
    if (!menu) return
    const down = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.('.ws-menu-wrap, .ws-menu')) setMenu(null)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null)
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('keydown', key)
    return () => (document.removeEventListener('pointerdown', down, true), document.removeEventListener('keydown', key))
  }, [menu])
  const [sessions, setSessions] = useState<Session[]>([])
  const [gitKey, setGitKey] = useState(0)
  const [notice, setNotice] = useState<string[] | null>(null)
  const [check, setCheck] = useState<WorkspaceCheck | null>(null)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [showSetup, setShowSetup] = useState(false)
  /** The sign-in of the project's AI where this project is: its steps, over the workspace */
  const [signInOpen, setSignInOpen] = useState(false)
  useEffect(() => setSignInOpen(false), [current, hidden])
  const loadCheck = () =>
    api<WorkspaceCheck>('GET', '/api/workspace/check').then(
      (c) => (setCheck(c), setCheckError(null)),
      (e: Error) => setCheckError(e.message),
    )
  useEffect(() => {
    void loadCheck()
  }, [])
  /** a guide from the Nodaro Setup notes */
  const openGuide = (title: string) => {
    const n = ws.notes.find((x) => !x.trashedAt && x.title === title)
    if (n) onOpenNote(n.id)
  }
  const handles = useRef(new Map<string, TermHandle>())
  /** terminal tabs whose session ended (tmux shows "[exited]"): never reused for a session of the same name */
  const endedTabs = useRef(new Set<string>())
  const lastTerm = useRef<Record<string, string>>({})

  const load = async () => {
    try {
      const r = await wapi<{ projects: Project[]; home: string; dirs: string[]; tmux: boolean; user: string | null; engines?: Engine[]; machines?: MachineBrief[]; claude?: ClaudeHere | null; codex?: ClaudeHere | null }>('GET', '/api/projects')
      setProjects(r.projects)
      setInfo({ home: r.home, dirs: r.dirs, tmux: r.tmux, user: r.user, engines: r.engines ?? [], machines: r.machines ?? [], claude: r.claude ?? null, codex: r.codex ?? null })
      setError(null)
      if (!r.projects.some((p) => p.id === current)) setCurrent(r.projects[0]?.id ?? null)
      if (!r.projects.length) setNewOpen(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  useEffect(() => {
    if (token) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])
  // the projects (and the machines, Claude's sign-in, tmux) keep up by themselves: a project added from
  // another device or an automation shows without closing the workspace. Only once there are projects,
  // so the "New project" form isn't opened again under the user.
  useLive(
    async () => {
      const r = await wapi<{ projects: Project[]; home: string; dirs: string[]; tmux: boolean; user: string | null; engines?: Engine[]; machines?: MachineBrief[]; claude?: ClaudeHere | null; codex?: ClaudeHere | null }>('GET', '/api/projects')
      setError(null)
      const same = <T,>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b)
      setProjects((old) => (old && same(old, r.projects) ? old : r.projects))
      const i = { home: r.home, dirs: r.dirs, tmux: r.tmux, user: r.user, engines: r.engines ?? [], machines: r.machines ?? [], claude: r.claude ?? null, codex: r.codex ?? null }
      setInfo((old) => (old && same(old, i) ? old : i))
      if (r.projects.length && !r.projects.some((p) => p.id === current)) setCurrent(r.projects[0].id)
    },
    30_000,
    !!token && !!projects?.length && !hidden,
  )
  // the Setup list ticks itself off while the user fixes things on the server
  useLive(() => loadCheck(), 10_000, !hidden && !checkError && !!check && !usable(check))
  useEffect(() => {
    if (current) localStorage.setItem(LAST, current)
  }, [current])

  // Settings › Advanced › Computers: open on that page
  useEffect(() => {
    const on = () => {
      if (takeComputers()) (setNewOpen(false), setMachinesOpen(true))
    }
    on()
    window.addEventListener('nodaro:computers', on)
    return () => window.removeEventListener('nodaro:computers', on)
  }, [])

  // "Watch it work" on a to-do an AI is working on: its project (the one whose key claimed it), then the automation's terminal
  const [watch, setWatch] = useState<WatchRequest | null>(null)
  useEffect(() => {
    const on = () => {
      const w = takeWatch()
      if (w) setWatch(w)
    }
    on() // asked for before this opened
    window.addEventListener('nodaro:watch-ai', on)
    return () => window.removeEventListener('nodaro:watch-ai', on)
  }, [])
  useEffect(() => {
    if (!watch || !token || !projects) return
    const p = watch.project ? projects.find((x) => x.id === watch.project) : watch.key ? projects.find((x) => x.keyId === watch.key) : undefined
    if (!p) {
      setWatch(null)
      setNotice([`${watch.by} isn’t working from one of your workspace projects (it’s an AI app of its own), so there’s nothing here to watch. Its progress shows on the to-do.`])
      return
    }
    // switch first; this runs again once the project's tabs are the current ones
    if (current !== p.id) return setCurrent(p.id)
    setWatch(null)
    if (!showRunning(p.id, watch.task)) {
      // nothing yet: automations look for newly marked to-dos every minute – its terminal opens once one starts
      // (the strip under the top bar says so, and goes once one starts)
      setWaiting({ project: p.id, name: p.name, by: watch.by, task: watch.task, since: Date.now() })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watch, token, projects, current])

  const runningAutos = useRunningAutomations()
  const work = useProjectWork()
  /** Open the terminal of the project's run for this to-do (or the one running). False: none is running. */
  const showRunning = (projectId: string, task?: string): boolean => {
    const here = runningAutos.filter((a) => a.projectId === projectId)
    if (!here.length) return false
    const forIt = task ? here.find((a) => a.refs?.some((r) => r.endsWith(`:${task}`))) : undefined
    const a = forIt ?? here[0]
    // its terminal isn't made yet (its model is being set up on Ollama): a tab now would be a shell of its own
    if (a.step && /ready on Ollama$/.test(a.step)) return false
    openWatched(a.session)
    setNotice(
      task && !forIt && a.tasks?.length
        ? [`“${a.name}” is running, but it started for another to-do (“${a.tasks[0].slice(0, 80)}”). This one may have been claimed from another terminal tab.`]
        : null,
    )
    return true
  }
  // waiting for a run to start (see above): open it when it does; say so plainly if none does
  const [waiting, setWaiting] = useState<{ project: string; name: string; by: string; task?: string; since: number } | null>(null)
  useEffect(() => {
    if (!waiting || current !== waiting.project) return
    if (showRunning(waiting.project, waiting.task)) return setWaiting(null)
    const t = setTimeout(() => {
      setWaiting(null)
      setNotice([
        `No automation of ${waiting.name} started, so ${waiting.by} is working on it some other way: in a terminal tab opened by hand (see Tabs), or it has just finished. Past runs are under Auto.`,
      ])
      setSide('auto')
      if (phone) setView('auto')
    }, 90_000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, runningAutos, current])

  const project = projects?.find((p) => p.id === current) ?? null
  // what this project's automations are doing now (or that one is awaited): redrawn every second for the times
  const runsHere = runningAutos.filter((a) => a.projectId === current)
  const [, setSecond] = useState(0)
  useEffect(() => {
    if (!runsHere.length && !waiting) return
    const t = setInterval(() => setSecond((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [runsHere.length, waiting])
  // an automation of this project running now: Auto spins, as Jobs does
  const autoBusy = Boolean(current && runningAutos.some((a) => a.projectId === current))
  // to-dos in this project's notes waiting on you (an AI asked, or left you something to do): a badge on Jobs
  const aiQ = useAiQueue(hidden ? 300_000 : 60_000).q
  const youHere = useMemo(() => (aiQ ? waitingOnYou(aiQ, current ?? null) : 0), [aiQ, current])
  /** Files and Git: the repository chosen in each project with several (none: the main one) */
  const [repoBy, setRepoBy] = useState<Record<string, string | null>>({})
  // another repository became a project's main one (here or on another device): its open files go with their folders
  const [before, setBefore] = useState(projects)
  if (projects !== before) {
    setBefore(projects)
    for (const p of projects ?? []) {
      const was = before?.find((x) => x.id === p.id)
      const up = was && was.dir !== p.dir ? was.repos?.find((r) => r.dir === p.dir) : undefined
      if (!was || !up) continue
      const old = p.repos?.find((r) => r.dir === was.dir)?.id
      setTabsBy((m) => ({
        ...m,
        [p.id]: (m[p.id] ?? []).flatMap((t): Tab[] => {
          if (t.kind !== 'code' && t.kind !== 'diff') return [t]
          if (t.repo === up.id) return [{ ...t, repo: undefined }]
          // (the old main folder, no longer part of the project: its files close)
          return t.repo ? [t] : old ? [{ ...t, repo: old }] : []
        }),
      }))
    }
  }
  const repoOf = (id: string | null | undefined) => (id ? (project?.repos?.find((r) => r.id === id) ?? null) : null)
  const repo = repoOf(current && repoBy[current])
  const tabs = (current && tabsBy[current]) || []
  const active = (current && activeBy[current]) || null
  const setTabs = (fn: (t: Tab[]) => Tab[]) => current && setTabsBy((m) => ({ ...m, [current]: fn(m[current] ?? []) }))
  // split view (not on phones: one tab at a time there)
  const panes = phone ? [] : ((current && splitBy[current]) || []).filter((id) => tabs.some((t) => t.id === id))
  const split = panes.length > 1
  const setSplit = (list: string[]) => current && setSplitBy((m) => ({ ...m, [current]: list.length > 1 ? list : [] }))
  /** shown now: the panes of the split view, or the active tab */
  const shown = (id: string) => (split ? panes.includes(id) : id === active)
  /** a tab chosen (from the tab bar, the files…) while tabs are split: it takes the place of the pane in use */
  const intoSplit = (id: string) => {
    if (!split || panes.includes(id)) return
    const at = active && panes.includes(active) ? panes.indexOf(active) : panes.length - 1
    setSplit(panes.map((x, i) => (i === at ? id : x)))
  }
  /** a tab dropped beside another: both are shown, with the others already split */
  const dropTab = (id: string, target: string, after: boolean) => {
    if (id === target) return
    const list = (split ? panes : [active && active !== id ? active : target]).filter((x) => x !== id)
    if (!list.includes(target)) list.push(target)
    list.splice(list.indexOf(target) + (after ? 1 : 0), 0, id)
    setSplit(list)
    if (current) setActiveBy((m) => ({ ...m, [current]: id }))
    const t = tabs.find((x) => x.id === id)
    if (t?.kind === 'term' && current) lastTerm.current[current] = id
  }
  /** a pane taken out of the split view (its tab stays open) */
  const unsplit = (id: string) => {
    const rest = panes.filter((x) => x !== id)
    setSplit(rest)
    if (active === id && current) setActiveBy((m) => ({ ...m, [current]: rest[0] ?? id }))
  }
  const activate = (id: string | null) => {
    if (!current) return
    if (id) intoSplit(id)
    setActiveBy((m) => ({ ...m, [current]: id }))
    if (id) setExpanded(false)
    if (phone && id) setView('tabs')
    const t = tabs.find((x) => x.id === id)
    if (t?.kind === 'term') lastTerm.current[current] = id!
  }

  const openTab = (t: Tab) => {
    setExpanded(false)
    const same = tabs.find((x) => (x.kind === 'preview' && t.kind === 'preview') || (x.kind === t.kind && 'path' in x && 'path' in t && x.path === t.path && x.repo === t.repo) || (x.kind === 'term' && t.kind === 'term' && x.session === t.session && !endedTabs.current.has(x.id)))
    if (same) return activate(same.id)
    // a tab of an earlier run of this session that has ended: a fresh tab takes its place
    const dead = t.kind === 'term' ? tabs.find((x) => x.kind === 'term' && x.session === t.session && endedTabs.current.has(x.id)) : undefined
    if (dead) {
      endedTabs.current.delete(dead.id)
      handles.current.delete(dead.id)
      setTabs((list) => list.map((x) => (x.id === dead.id ? t : x)))
      if (split) setSplit(panes.map((x) => (x === dead.id ? t.id : x)))
      if (current) setActiveBy((m) => ({ ...m, [current]: t.id }))
      if (current) lastTerm.current[current] = t.id
      if (phone) setView('tabs')
      return
    }
    setTabs((list) => [...list, t])
    intoSplit(t.id)
    if (current) setActiveBy((m) => ({ ...m, [current]: t.id }))
    if (t.kind === 'term' && current) lastTerm.current[current] = t.id
    if (phone) setView('tabs')
  }
  /** an automation's terminal (its tmux session): its tab, or a new one */
  const openWatched = (session: string) => {
    const open = tabs.find((t) => t.kind === 'term' && t.session === session && !endedTabs.current.has(t.id))
    if (open) activate(open.id)
    else openTab({ id: uid(), kind: 'term', session, label: session })
  }
  /** the project run, and what it shows (one tab per project) */
  const openPreview = () => openTab({ id: uid(), kind: 'preview' })
  const openTerm = (label?: string) => {
    const used = new Set(tabs.filter((t) => t.kind === 'term').map((t) => (t as { label: string }).label))
    let n = 1
    while (used.has(String(n))) n++
    const l = label ?? String(n)
    const id = uid()
    openTab({ id, kind: 'term', session: l, label: l })
    return id
  }
  /** A terminal tab that runs a command as soon as its shell is up (e.g. signing in to GitHub). */
  const runInTerm = (label: string, command: string) => {
    const open = tabs.find((t) => t.kind === 'term' && t.label === label)
    const id = open ? open.id : openTerm(label)
    if (open) activate(id)
    const wait = (tries: number) => {
      const h = handles.current.get(id)
      if (h?.ready) {
        h.send(`${command}\r`)
        setTimeout(() => h.focus(), 50)
      } else if (tries) setTimeout(() => wait(tries - 1), 300)
    }
    wait(40)
  }
  const closeTab = (id: string) => {
    const t = tabs.find((x) => x.id === id)
    if (t?.kind === 'code' && t.dirty && !confirm(`${base(t.path)} has changes that aren’t saved. Close it anyway?`)) return
    handles.current.delete(id)
    endedTabs.current.delete(id)
    const rest = tabs.filter((x) => x.id !== id)
    setTabs(() => rest)
    const left = panes.filter((x) => x !== id)
    if (panes.includes(id)) setSplit(left)
    if (active === id && current) setActiveBy((m) => ({ ...m, [current]: (left.length ? left[0] : rest[rest.length - 1]?.id) ?? null }))
  }

  /** Type into the terminal running the AI: the active one, the last one used, or a new one that starts the project's AI. */
  const toAi = (text: string) => {
    if (!current) return
    const ai = project?.ai ?? 'claude'
    // (not one running the other AI; one you opened yourself may run either)
    const fits = (t: Tab | undefined) => t?.kind === 'term' && !t.session.startsWith(ai === 'codex' ? 'claude' : 'codex')
    const target = [tabs.find((t) => t.id === active), tabs.find((t) => t.id === lastTerm.current[current]), tabs.find((t) => t.kind === 'term' && t.session.startsWith(ai))].find(fits)?.id
    if (!target) return void startAi(text)
    handles.current.get(target)?.send(text)
    activate(target)
    setTimeout(() => handles.current.get(target)?.focus(), 50)
  }

  /** A tab with the project's AI (or the one named): back to a session of it still running on the server, or a new one that starts it (then types `text`). */
  const startAi = async (text = '', engine: Engine | null = null, ai: 'claude' | 'codex' = project?.ai ?? 'claude') => {
    if (!current) return
    const running = await wapi<{ sessions: Session[] }>('GET', `/api/projects/${current}/sessions`).then((r) => r.sessions, () => [] as Session[])
    const open = new Set(tabs.filter((t) => t.kind === 'term').map((t) => (t as { session: string }).session))
    // one name per engine: a tab for one model never reattaches to another's session
    const prefix = engine ? `local-${engine.model.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'ai'}` : ai
    const back = running.find((s) => s.label.startsWith(prefix) && !open.has(s.label))
    if (back) {
      const id = uid()
      openTab({ id, kind: 'term', session: back.label, label: back.label })
      if (text) setTimeout(() => handles.current.get(id)?.send(text), 1500)
      return
    }
    let command = `${engine ? engine.command : 'claude'}${addDirs(project)}`
    let typed = text
    if (!engine && ai === 'codex') {
      try {
        command = (await wapi<{ command: string }>('POST', `/api/projects/${current}/codex`)).command
      } catch (e) {
        return setNotice([`❌ ${(e as Error).message}`])
      }
      // something to do right away is given as it starts. The start of a question can't be, and Codex may first ask whether
      // you trust the folder, where typed text would pick an answer: it's left to you
      if (text.endsWith('\r')) {
        command += ` '${text.trim().replace(/'/g, `'\\''`)}'`
      } else if (text) setNotice(['Codex is starting. Once it’s ready for your question, tap the button again to put this in.'])
      typed = ''
    }
    const taken = new Set([...running.map((s) => s.label), ...open])
    let label = prefix
    for (let n = 2; taken.has(label); n++) label = `${prefix}-${n}`
    const id = openTerm(label)
    const wait = (tries: number) => {
      const h = handles.current.get(id)
      if (h?.ready) {
        // on your own model: the server's Ollama, through the API Claude Code speaks (the server fills in its address)
        h.send(`${command}\r`)
        if (typed) setTimeout(() => h.send(typed), 2500)
      } else if (tries) setTimeout(() => wait(tries - 1), 300)
    }
    wait(40)
  }

  const ticketFor = (session: string) => async () => {
    const r = await wapi<{ ticket: string }>('POST', '/api/terminal/open', { project: current, session })
    return r.ticket
  }

  const loadSessions = async () => {
    if (!current) return
    setSessions(await wapi<{ sessions: Session[] }>('GET', `/api/projects/${current}/sessions`).then((r) => r.sessions, () => []))
  }

  const openNote = (id: string, find?: string) => onOpenNote(id, find)
  /** go to a to-do in its note ("noteId:aiId") */
  const openTodo = (ref: string) => void openItem(ref.split(':')[0], ref.split(':')[1], { open: openNote })

  if (!check || !usable(check)) {
    if (hidden) return null
    return (
      <div className={overlayClass} role="dialog" aria-label="Workspace">
        {docked && <DockResizer place={place} />}
        <div className="ws-top">
          <span className="ws-title">Workspace</span>
          <span className="ws-grow" />
          {topEnd}
        </div>
        <div className="ws-scroll">
          {checkError ? (
            <WorkspaceError
              message={/not found/i.test(checkError) ? checkError + ' – the server is older than the workspace: update it with sudo nodaro-update.' : checkError}
              retry={loadCheck}
            />
          ) : !check ? (
            <p className="ws-empty">Looking at the server…</p>
          ) : (
            <Setup check={check} onRecheck={() => void loadCheck()} onOpenGuide={openGuide} onClose={onClose} />
          )}
        </div>
      </div>
    )
  }
  if (!token) return hidden ? null : <Unlock className={overlayClass} docked={docked} place={place} topEnd={topEnd} coming={coming} extras={<Setup compact check={check} onRecheck={() => void loadCheck()} onOpenGuide={openGuide} />} />

  const picker = project && <RepoPicker project={project} repo={repo?.id ?? null} onPick={(r) => setRepoBy((m) => ({ ...m, [project.id]: r }))} />
  /** Files and Git start afresh in another project or repository (a commit message being written belongs to one) */
  const here = `${current}/${repo?.id ?? ''}`
  const sideBody = (which: Side) =>
    !project ? null : which === 'files' ? (
      <>
        {picker}
        <FileTree key={here} project={project.id} repo={repo} live={!hidden} onOpen={(p) => openTab({ id: uid(), kind: 'code', path: p, repo: repo?.id })} onSendToAi={toAi} ai={aiName(project)} />
      </>
    ) : which === 'git' ? (
      <>
        {picker}
        <GitPanel key={here} project={project.id} repo={repo?.id ?? null} live={!hidden} refreshKey={gitKey} onDiff={(p) => openTab({ id: uid(), kind: 'diff', path: p, repo: repo?.id })} onRunInTerminal={runInTerm} />
      </>
    ) : which === 'jobs' ? (
      <JobsTab project={project.id} onWatch={openWatched} onOpenNote={openNote} />
    ) : which === 'auto' ? (
      <AutomationsPanel
        project={project.id}
        hidden={hidden}
        onWatch={openWatched}
        onOpenNote={openNote}
      />
    ) : (
      <NotesPanel project={project} onOpenNote={openNote} onSendToAi={toAi} />
    )

  // the split view's grid: side by side where it's wide, one above another where it's tall; more than 3 make two rows (columns)
  const grid = (() => {
    const n = panes.length
    const across = n <= 3 ? n : Math.ceil(n / 2)
    const down = Math.ceil(n / across)
    const cols = bodyWide ? across : down
    const rows = bodyWide ? down : across
    return {
      style: { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` } as React.CSSProperties,
      place: (i: number): React.CSSProperties => {
        if (i < 0) return {}
        // row by row where it's wide, column by column where it's tall; the last one fills what's left of its line
        const line = Math.floor(i / across)
        const at = i % across
        const last = i === n - 1 && at < across - 1
        return bodyWide ? { gridRow: line + 1, gridColumn: last ? `${at + 1} / -1` : at + 1 } : { gridColumn: line + 1, gridRow: last ? `${at + 1} / -1` : at + 1 }
      },
    }
  })()
  /** where a dragged tab would go: the half of the pane under the pointer (left/right where it's wide, top/bottom where it's tall) */
  const dropTarget = (x: number, y: number): DropAt | null => {
    const body = bodyEl
    if (!body) return null
    const outer = body.getBoundingClientRect()
    for (const el of body.querySelectorAll<HTMLElement>(':scope > .ws-pane')) {
      if (el.style.display === 'none') continue
      const r = el.getBoundingClientRect()
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue
      const after = bodyWide ? x > r.left + r.width / 2 : y > r.top + r.height / 2
      const box = bodyWide
        ? { left: r.left - outer.left + (after ? r.width / 2 : 0), top: r.top - outer.top, width: r.width / 2, height: r.height }
        : { left: r.left - outer.left, top: r.top - outer.top + (after ? r.height / 2 : 0), width: r.width, height: r.height / 2 }
      return { target: el.dataset.pane!, after, box }
    }
    // nothing shown yet: the whole area
    return null
  }
  /** an automation at work: which AI, where it is, for how long (phones: a bar under the top; bigger screens: a chip in it) */
  const slowRun = (r: (typeof runsHere)[number]) => Boolean(r.step?.startsWith('Waiting for') && r.stepAt && Date.now() - r.stepAt > 60_000)
  const runAbout = (r: (typeof runsHere)[number]) =>
    `“${r.name}” running ${agoText(r.since)}` +
    (r.tasks?.length ? ` for “${r.tasks[0].slice(0, 60)}${r.tasks[0].length > 60 ? '…' : ''}”${r.tasks.length > 1 ? ` and ${r.tasks.length - 1} more` : ''}` : '') +
    (slowRun(r) ? ' · still running: a local model can take minutes to read Claude Code’s instructions before its first word' : '')
  const canWatch = (r: (typeof runsHere)[number]) => !(r.step && /ready on Ollama$/.test(r.step))
  const waitingHere = Boolean(waiting && waiting.project === current && !runsHere.length)
  const runChips = (
    <>
      {waitingHere && waiting && (
        <span className="ws-run-chip waiting" role="status" title="Automations look for newly marked to-dos once a minute; its terminal opens here as soon as one starts.">
          <span className="ws-run-dot" />
          <span className="ws-run-chip-text">Waiting for an automation · {agoText(waiting.since)}</span>
        </span>
      )}
      {runsHere.map((r) => (
        <Fragment key={r.id}>
          <button
            className={`ws-run-chip${slowRun(r) ? ' slow' : ''}`}
            role="status"
            disabled={!canWatch(r)}
            onClick={() => openWatched(r.session)}
            title={`${r.agent ?? 'Claude'} · ${r.step ?? 'Working'}${r.detail ? ` (${r.detail})` : ''}\n${runAbout(r)}${canWatch(r) ? '\nClick to watch its terminal' : ''}`}
          >
            <span className="ws-run-dot" />
            <span className="ws-run-chip-text">
              <b>{r.agent ?? 'Claude'}</b> · {r.step ?? 'Working'}
              {r.stepAt ? ` · ${agoText(r.stepAt)}` : ''}
            </span>
            {canWatch(r) && <SquareTerminal size={13} />}
          </button>
          {r.refs?.[0] && (
            <button className="icon" onClick={() => openTodo(r.refs![0])} aria-label="Go to its to-do in the note" title="Go to its to-do in the note">
              <ListTodo size={16} />
            </button>
          )}
        </Fragment>
      ))}
    </>
  )
  const runBars = (
    <>
      {waitingHere && waiting && (
        <div className="ws-run waiting" role="status">
          <span className="ws-run-dot" />
          <span className="ws-run-text">
            <b>Waiting for an automation to start</b> · {agoText(waiting.since)}
            <span className="ws-run-sub">Automations look for newly marked to-dos once a minute; its terminal opens here as soon as one starts.</span>
          </span>
        </div>
      )}
      {runsHere.map((r) => (
        <div key={r.id} className={`ws-run${slowRun(r) ? ' slow' : ''}`} role="status">
          <span className="ws-run-dot" />
          <span className="ws-run-text">
            <b>{r.agent ?? 'Claude'}</b> · {r.step ?? 'Working'}
            {r.detail ? <span className="ws-run-detail"> ({r.detail})</span> : null}
            {r.stepAt ? ` · ${agoText(r.stepAt)}` : ''}
            <span className="ws-run-sub">{runAbout(r)}</span>
          </span>
          {r.refs?.[0] && <button onClick={() => openTodo(r.refs![0])} title="Go to its to-do in the note">To-do</button>}
          {canWatch(r) && <button onClick={() => openWatched(r.session)}>Terminal</button>}
        </div>
      ))}
    </>
  )
  const sideTabs: { id: Side; icon: React.ReactNode; label: string }[] = [
    { id: 'files', icon: <FolderTree size={16} />, label: 'Files' },
    { id: 'git', icon: <GitBranch size={16} />, label: 'Git' },
    { id: 'notes', icon: <NotebookText size={16} />, label: 'Notes' },
    {
      id: 'jobs',
      icon: (
        <span className="ws-side-icon">
          <ListOrdered size={16} />
          {youHere > 0 && <span className="ws-side-badge" title={`${youHere} waiting on you`}>{youHere > 99 ? '99+' : youHere}</span>}
        </span>
      ),
      label: 'Jobs',
    },
    { id: 'auto', icon: autoBusy ? <Loader2 size={16} className="spin" /> : <Zap size={16} />, label: 'Auto' },
  ]
  const shownSide: Side = phone ? (view === 'tabs' ? side : view) : side
  /** big screens: hide/show the side panel. It sits in the top bar at the panel's outer edge, so it never moves when the panel comes and goes */
  const sideToggle = !phone && project && !newOpen && !showSetup && !machinesOpen ? <SideToggle open={sideOpen} at={sidePlace} onToggle={() => setSideOpen(!sideOpen)} /> : null

  return (
    <div className={overlayClass} style={{ display: hidden ? 'none' : undefined }} role="dialog" aria-label="Workspace">
      {docked && <DockResizer place={place} />}
      <div className="ws-top">
        {sideToggle && sidePlace !== 'right' && sideToggle}
        <select className="ws-project" value={current ?? ''} onChange={(e) => (e.target.value === '__new' ? (setEditing(null), setNewOpen(true)) : setCurrent(e.target.value))} aria-label="Project">
          {!projects?.length && <option value="">No projects yet</option>}
          {projects?.map((p) => {
            const w = workLabel(work.find((x) => x.projectId === p.id), runningAutos)
            return (
              <option key={p.id} value={p.id}>
                {w ? `${p.name} · ${w}` : p.name}
              </option>
            )
          })}
          <option value="__new">New project…</option>
        </select>
        {project && <ProjectWhere project={project} info={info} />}
        <span className="ws-grow" />
        {!phone && (waitingHere || runsHere.length > 0) && <span className="ws-run-chips">{runChips}</span>}
        {sideToggle && sidePlace === 'right' && sideToggle}
        {project && (
          <div className="ws-menu-wrap">
            <button className="icon" onClick={() => setMenu(menu === 'project' ? null : 'project')} aria-label="Project menu" title="Project">
              <MoreHorizontal size={18} />
            </button>
            {menu === 'project' && (
              <div className="ws-menu" onClick={() => setMenu(null)}>
                {/* not over a project's form being filled in: it would close it */}
                {!newOpen && (
                  <button onClick={() => (setMachinesOpen(false), setShowSetup(false), openPreview())}>
                    <Play size={15} /> Run and preview
                  </button>
                )}
                <button onClick={() => void wapi<{ messages: string[] }>('POST', `/api/projects/${project.id}/claude`).then((r) => setNotice(r.messages), (e: Error) => setNotice([`❌ ${e.message}`]))}>
                  <Bot size={15} /> Connect AI to its notes again
                </button>
                {!(project?.machineId && !info?.machines.some((m) => m.id === project.machineId && m.ready && m.online !== false)) && (
                  <button onClick={() => (setNewOpen(false), setMachinesOpen(false), setSignInOpen(true))}>
                    <LogIn size={15} /> {aiName(project)}’s sign-in…
                  </button>
                )}
                <button onClick={() => (setMachinesOpen(false), setEditing(project), setNewOpen(true))}>
                  <Pencil size={15} /> Edit project…
                </button>
                <button onClick={() => (setEditing(null), setNewOpen(true))}>
                  <Plus size={15} /> New project…
                </button>
                <button onClick={() => (setNewOpen(false), setMachinesOpen(true))}>
                  <Laptop size={15} /> Computers…
                </button>
                <button onClick={() => (setShowSetup(true), void loadCheck())}>
                  <ListChecks size={15} /> Setup checklist
                </button>
                <button
                  onClick={() => {
                    if (!confirm(`Forget the project “${project.name}”? Its files and notes stay; the AI’s key for it is switched off.`)) return
                    void wapi('DELETE', `/api/projects/${project.id}`).then(load)
                  }}
                >
                  <X size={15} /> Forget this project
                </button>
              </div>
            )}
          </div>
        )}
        <button className="icon" onClick={() => void lock()} aria-label="Lock" title="Lock (asks for the password again)">
          <Lock size={17} />
        </button>
        {topEnd}
      </div>
      {notice && (
        <div className="ws-notice">
          {notice.map((m) => (
            <p key={m}>{m}</p>
          ))}
          <button className="icon" onClick={() => setNotice(null)} aria-label="Close">
            <X size={15} />
          </button>
        </div>
      )}
      {project && info && !newOpen && !machinesOpen && (
        <ProjectWarnings
          project={project}
          info={info}
          live={!hidden}
          signIn={signInOpen}
          onSignIn={setSignInOpen}
          onChanged={() => void load()}
          onTerminal={(c) => {
            runInTerm('install-tmux', c)
            if (phone) setView('tabs')
          }}
        />
      )}
      {phone && runBars}
      {error && <WorkspaceError message={error} retry={load} auto={!hidden && !projects} />}
      {showSetup && (
        <div className="ws-scroll ws-setup-over">
          <Setup check={check} onRecheck={() => void loadCheck()} onOpenGuide={openGuide} />
          <div className="row ws-setup-done">
            <button onClick={() => setShowSetup(false)}>Done</button>
          </div>
        </div>
      )}
      {machinesOpen && (
        <div className="ws-scroll">
          <Machines onChanged={() => void load()} onDone={() => setMachinesOpen(false)} />
        </div>
      )}
      {newOpen && info && !machinesOpen && (
        <NewProject
          key={editing?.id ?? 'new'}
          info={info}
          // (as it is now: its repositories can change places while the form is open)
          editing={editing && (projects?.find((p) => p.id === editing.id) ?? editing)}
          onComputers={() => setMachinesOpen(true)}
          folders={ws.folders.filter((f) => !f.trashedAt && (!ws.archivedFolderIds.has(f.id) || f.id === editing?.folderId))}
          unsaved={Boolean(editing && tabsBy[editing.id]?.some((t) => t.kind === 'code' && t.dirty))}
          onChanged={() => void load()}
          onCancel={projects?.length ? () => (setNewOpen(false), setEditing(null)) : onClose}
          onMade={(p, messages) => {
            setNewOpen(false)
            setEditing(null)
            setNotice(messages)
            setCurrent(p.id)
            void load()
          }}
        />
      )}
      {!newOpen && !showSetup && !machinesOpen && project && (
        <div className="ws-body">
          {(phone ? view !== 'tabs' : sideOpen) && (
            <aside className={fullPanel ? 'ws-side ws-expanded' : 'ws-side'}>
              {!phone && (
                <div className="ws-side-tabs">
                  {sideTabs.map((t) => (
                    <button key={t.id} className={side === t.id ? 'on' : undefined} title={t.label} aria-label={t.label} onClick={() => (setSide(t.id), t.id === 'git' && setGitKey((k) => k + 1))}>
                      {t.icon}
                      <span className="ws-side-label">{t.label}</span>
                    </button>
                  ))}
                  <button className="ws-expand" title={expandLabel} aria-label={expandLabel} onClick={() => setExpanded(!expanded)}>
                    {fullPanel ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                  </button>
                </div>
              )}
              {sideBody(shownSide)}
              {!phone && !fullPanel && <SideResizer at={sidePlace} />}
            </aside>
          )}
          <main className="ws-main" style={{ display: fullPanel || (phone && view !== 'tabs') ? 'none' : undefined }}>
            <div className="ws-tabs">
              {/* only the tabs scroll: a scrolling box would clip the + menu that drops below it */}
              <div className="ws-tab-list">
              {tabs.map((t) => (
                <div
                  key={t.id}
                  className={`ws-tab${t.id === active ? ' on' : ''}${split && panes.includes(t.id) ? ' shown' : ''}`}
                  draggable={!phone}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(TAB_MIME, t.id)
                    e.dataTransfer.effectAllowed = 'move'
                    // next tick: changing the page during dragstart can cancel the drag
                    setTimeout(() => setDragTab(t.id))
                  }}
                  onDragEnd={() => (setDragTab(null), setDropAt(null))}
                >
                  <button onClick={() => activate(t.id)} title={`${t.kind === 'preview' ? 'Run the project and see it' : 'path' in t ? `${t.repo ? `${repoOf(t.repo)?.name ?? 'another repository'}: ` : ''}${t.path}` : `Terminal ${t.label}`}${phone ? '' : ' · drag it into the tabs’ area to see it beside another'}`}>
                    {t.kind === 'term' ? <SquareTerminal size={13} /> : t.kind === 'preview' ? <Play size={13} /> : t.kind === 'diff' ? <FileDiff size={13} /> : <FileCode size={13} />}
                    {t.kind === 'term' ? t.label : t.kind === 'preview' ? 'Preview' : base(t.path)}
                    {t.kind === 'code' && t.dirty ? ' •' : ''}
                  </button>
                  <button className="ws-tab-x" onClick={() => closeTab(t.id)} aria-label="Close the tab">
                    <X size={12} />
                  </button>
                </div>
              ))}
              </div>
              <div className="ws-menu-wrap">
                <button className="ws-tab-plus" onClick={() => (setMenu(menu === 'plus' ? null : 'plus'), void loadSessions())} aria-label="New terminal" title="New terminal">
                  <Plus size={15} />
                </button>
                {menu === 'plus' && (
                  <div className="ws-menu" onClick={() => setMenu(null)}>
                    <button onClick={() => openTerm()}>
                      <SquareTerminal size={15} /> New terminal
                    </button>
                    <button onClick={() => void startAi()}>
                      <Bot size={15} /> New terminal with {aiName(project)}
                    </button>
                    <button onClick={() => void startAi('', null, project.ai === 'codex' ? 'claude' : 'codex')}>
                      <Bot size={15} /> New terminal with {project.ai === 'codex' ? 'Claude' : 'Codex'}
                    </button>
                    <button onClick={openPreview}>
                      <Play size={15} /> Run and preview
                    </button>
                    {info?.engines.map((e) => (
                      <button key={e.id} onClick={() => void startAi('', e)} title={`Claude Code, running on ${e.model} (your own AI) instead of Anthropic’s`}>
                        <Bot size={15} /> Claude Code on {e.name} <small>({e.model})</small>
                      </button>
                    ))}
                    {sessions
                      .filter((s) => !tabs.some((t) => t.kind === 'term' && t.session === s.label))
                      .map((s) => (
                        <button key={s.name} onClick={() => openTab({ id: uid(), kind: 'term', session: s.label, label: s.label })}>
                          <SquareTerminal size={15} /> Back to “{s.label}” <small>(running since {new Date(s.created).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})</small>
                        </button>
                      ))}
                    {!info?.tmux && <p className="ws-menu-note">Install tmux on the server (sudo apt install tmux) so terminals keep running when you close them.</p>}
                  </div>
                )}
              </div>
              <button className="ws-tab-preview" onClick={openPreview} aria-label="Run and preview" title="Run the project and see it beside its code">
                <Play size={13} /> Preview
              </button>
            </div>
            <div className={`ws-tab-body${split ? ' split' : ''}`} ref={bodyRef} style={split ? grid.style : undefined}>
              {!tabs.length && (
                <div className="ws-empty ws-start">
                  <p>Open a file from the side, or start a terminal.</p>
                  <div className="row">
                    <button onClick={() => void startAi()}>
                      <Bot size={15} /> Terminal with {aiName(project)}
                    </button>
                    <button onClick={() => openTerm()}>
                      <SquareTerminal size={15} /> Terminal
                    </button>
                    <button onClick={openPreview}>
                      <Play size={15} /> Run and preview
                    </button>
                  </div>
                </div>
              )}
              {tabs.map((t) => (
                <div
                  key={t.id}
                  className={`ws-pane${split && t.id === active ? ' on' : ''}`}
                  data-pane={t.id}
                  style={{ display: shown(t.id) ? undefined : 'none', ...(split ? grid.place(panes.indexOf(t.id)) : null) }}
                  onPointerDownCapture={() => split && t.id !== active && current && setActiveBy((m) => ({ ...m, [current]: t.id }))}
                >
                {split && shown(t.id) && (
                  <button className="ws-pane-x" onClick={() => unsplit(t.id)} aria-label="Take it out of the split view" title="Take it out of the split view (the tab stays open)">
                    <X size={12} />
                  </button>
                )}
                {'path' in t && t.repo && !repoOf(t.repo) ? (
                  <p className="ws-empty">This file’s repository isn’t in the project any more. Add it again in Edit project, or close the tab.</p>
                ) : t.kind === 'term' ? (
                  <TermSession
                    getTicket={ticketFor(t.session)}
                    visible={shown(t.id)}
                    focus={t.id === active}
                    touch={touch}
                    handle={(h) => handles.current.set(t.id, h)}
                    onEnded={() => (endedTabs.current.add(t.id), setGitKey((k) => k + 1))}
                  />
                ) : t.kind === 'preview' ? (
                  <PreviewTab
                    key={project.id}
                    project={project}
                    machines={info?.machines ?? []}
                    visible={shown(t.id) && !hidden}
                    onTerminal={() => openWatched(RUN_TAB)}
                    onOpenTodo={openTodo}
                  />
                ) : t.kind === 'code' ? (
                  <Suspense fallback={<p className="ws-empty">Opening…</p>}>
                    <CodeTab
                      project={project.id}
                      repo={repoOf(t.repo)}
                      path={t.path}
                      visible={shown(t.id)}
                      onDirty={(d) => setTabs((list) => list.map((x) => (x.id === t.id ? { ...x, dirty: d } : x)))}
                      onSendToAi={toAi}
                      ai={aiName(project)}
                    />
                  </Suspense>
                ) : (
                  <DiffTab project={project.id} repo={t.repo ?? null} path={t.path} visible={shown(t.id)} />
                )}
                </div>
              ))}
              {dragTab && (
                <div
                  className="ws-drop"
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(TAB_MIME)) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    setDropAt(dropTarget(e.clientX, e.clientY))
                  }}
                  onDragLeave={(e) => e.currentTarget === e.target && setDropAt(null)}
                  onDrop={(e) => {
                    e.preventDefault()
                    const id = e.dataTransfer.getData(TAB_MIME) || dragTab
                    const at = dropTarget(e.clientX, e.clientY)
                    setDragTab(null)
                    setDropAt(null)
                    if (id && at) dropTab(id, at.target, at.after)
                    else if (id) activate(id)
                  }}
                >
                  {dropAt && <div className="ws-drop-half" style={dropAt.box} />}
                </div>
              )}
            </div>
          </main>
        </div>
      )}
      {phone && project && !newOpen && !showSetup && (
        <nav className="ws-nav">
          {sideTabs.map((t) => (
            <button key={t.id} className={view === t.id ? 'on' : undefined} onClick={() => (setView(t.id), setSide(t.id), t.id === 'git' && setGitKey((k) => k + 1))}>
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
          <button className={view === 'tabs' ? 'on' : undefined} onClick={() => setView('tabs')}>
            <SquareTerminal size={16} />
            <span>Tabs{tabs.length ? ` (${tabs.length})` : ''}</span>
          </button>
        </nav>
      )}
    </div>
  )
}

/** "45 s", "3 min 05 s": how long since */
function agoText(t: number): string {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000))
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`
}
