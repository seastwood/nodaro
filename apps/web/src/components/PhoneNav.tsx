import { useEffect, useRef, type ReactNode } from 'react'
import { useRootClass } from '../lib/rootClass'
import { SearchCheck } from 'lucide-react'
import { daysUntil } from '@nodaro/core'
import { FolderGlyph, TintIcon, WORKSPACE_COLOR } from '../lib/folderLook'
import { Store, useStore } from '../lib/store'
import { useKeyboardComing, useKeyboardOpen } from '../lib/keyboard'
import { useUnreadChats } from '../lib/chatList'
import { useWaitingOnYou } from '../lib/aiQueue'
import { useRunningAutomations } from '../lib/jobs'
import { isSyncConfigured } from '../lib/settings'
import { navScroll } from '../lib/navScroll'
import { PLACES, placeFolder, placeSearch, usePhonePlaces, type PlaceId } from '../lib/phonePlaces'
import { useDueCards } from '../lib/studyCount'
import { useWorkspace } from '../lib/workspace'

/**
 * Phones: the app's places in a bar along the bottom (instead of pills floating over the note).
 * It floats a little above the edge, frosted, like the tab bars of iOS apps. Scrolling down shrinks
 * it to one round button with the place you're in (a quick scroll back up brings it back) and a swipe down
 * on it shrinks it until you tap it again. Which places it has is up to you (lib/phonePlaces): holding
 * a finger on it opens that choice. It steps aside for the keyboard and for drawing.
 */
export const phoneNav = new Store<{ min: false | 'scroll' | 'swipe' }>({ min: false })
const shrink = (how: 'scroll' | 'swipe') => phoneNav.set({ min: how })
const grow = () => phoneNav.set({ min: false })

interface Tab {
  id: PlaceId
  label: string
  icon: ReactNode
  badge?: ReactNode
}

export function PhoneNav({
  active,
  where,
  onTab,
  onCustomize,
}: {
  active: PlaceId
  /** the screen showing (folders, a list, a note…): a new one shows the whole bar again */
  where: string
  onTab: (t: PlaceId) => void
  /** choose what's in the bar */
  onCustomize: () => void
}) {
  const min = useStore(phoneNav, (s) => s.min)
  const keyboardOpen = useKeyboardOpen()
  const keyboardComing = useKeyboardComing()
  const unread = useUnreadChats()
  const forYou = useWaitingOnYou(isSyncConfigured())
  const running = useRunningAutomations().length > 0
  useShrinkOnScroll()
  // another screen: the bar comes back (unless it was swiped away)
  useEffect(() => {
    if (phoneNav.get().min === 'scroll') grow()
  }, [where])

  useRootClass('has-phone-nav')
  const { places, folders, searches } = usePhonePlaces()
  const has = (id: PlaceId) => places.includes(id)
  const { notes } = useWorkspace()
  const due = has('calendar') ? notes.reduce((n, x) => n + (x.trashedAt || x.template ? 0 : x.due.filter((d) => !d.done && daysUntil(d.date) <= 0).length), 0) : 0
  const cards = useDueCards().due
  const count = (n: number, what: string, you = '') => (n ? <span className={`phone-nav-badge${you}`} title={`${n} ${what}`}>{n > 99 ? '99+' : n}</span> : null)
  const badge = (id: PlaceId): ReactNode => {
    if (id === 'tasks') return count(forYou, 'waiting on you', ' you')
    if (id === 'chats') return count(unread, 'not read yet')
    if (id === 'calendar') return count(due, 'due today or overdue')
    if (id === 'flashcards') return count(cards, 'to study', ' you')
    return id === 'workspace' && running ? <span className="phone-nav-dot" title="An automation is running" /> : null
  }
  const tabs = places.map((id): Tab => {
    const size = { size: 22, strokeWidth: 1.9 }
    const folder = folders.find((f) => f.id === placeFolder(id))
    if (folder) return { id, label: folder.name, icon: <FolderGlyph folder={folder} size={22} /> }
    const search = searches.find((s) => s.id === placeSearch(id))
    if (search) return { id, label: search.query, icon: <SearchCheck {...size} /> }
    const p = PLACES.find((x) => x.id === id) ?? PLACES[0]
    return { id, label: p.label, icon: id === 'workspace' ? <TintIcon icon={p.icon} color={WORKSPACE_COLOR} {...size} /> : <p.icon {...size} />, badge: badge(id) }
  })
  const current = tabs.find((t) => t.id === active) ?? tabs.find((t) => t.id === 'notes')!

  // a swipe down on the bar puts it away (until it's tapped); a finger held on it chooses what's in it
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null)
  const swiped = useRef(false)
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(hold.current), [])
  const onDown = (e: React.PointerEvent) => {
    swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
    swiped.current = false
    clearTimeout(hold.current)
    if (e.button === 0)
      hold.current = setTimeout(() => {
        swipe.current = null
        swiped.current = true
        onCustomize()
      }, 550)
  }
  const onMove = (e: React.PointerEvent) => {
    const s = swipe.current
    if (!s || s.id !== e.pointerId) return
    const dy = e.clientY - s.y
    if (Math.hypot(e.clientX - s.x, dy) > 10) clearTimeout(hold.current)
    if (dy > 18 && dy > Math.abs(e.clientX - s.x) * 1.5) {
      swipe.current = null
      swiped.current = true
      shrink('swipe')
    }
  }
  const onUp = () => {
    clearTimeout(hold.current)
    swipe.current = null
  }

  return (
    <div className={`phone-nav${min ? ' min' : ''}${keyboardOpen ? ' away' : keyboardComing ? ' coming' : ''}`}>
      <nav
        className="phone-nav-bar"
        aria-label="Places"
        aria-hidden={min ? true : undefined}
        inert={min ? true : undefined}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={onUp}
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            className={`phone-nav-tab${t.id === current.id ? ' on' : ''}`}
            aria-current={t.id === current.id ? 'page' : undefined}
            onClick={() => {
              // the end of a swipe (or of holding it) isn't a tap
              if (swiped.current) return void (swiped.current = false)
              onTab(t.id)
            }}
          >
            <span className="phone-nav-icon">
              {t.icon}
              {t.badge}
            </span>
            <span className="phone-nav-label">{t.label}</span>
          </button>
        ))}
      </nav>
      <button
        className="phone-nav-mini"
        aria-label={`${current.label} – show the bar`}
        title="Show the bar"
        aria-hidden={min ? undefined : true}
        inert={min ? undefined : true}
        onClick={grow}
      >
        <span className="phone-nav-icon">
          {current.icon}
          {tabs.some((t) => t.badge) && <span className="phone-nav-dot" />}
        </span>
      </button>
    </div>
  )
}

/**
 * Scrolling down a list or a note shrinks the bar; a quick scroll up (or reaching the top) brings it
 * back (lib/navScroll). One listener for every scrolling box in the app (scroll events don't bubble,
 * but they can be caught).
 */
function useShrinkOnScroll() {
  useEffect(() => {
    const scrolled = navScroll()
    const on = (e: Event) => {
      const el = e.target
      if (!(el instanceof Element) || !el.closest('.app') || el.closest('.dialog, .menu, .ws-overlay')) return
      const act = scrolled(el, el.scrollTop, e.timeStamp)
      const state = phoneNav.get().min
      if (act === 'shrink' && !state) shrink('scroll')
      else if ((act === 'grow' || act === 'top') && state === 'scroll') grow()
    }
    document.addEventListener('scroll', on, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', on, { capture: true })
  }, [])
}
