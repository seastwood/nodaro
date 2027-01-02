import { holdCaretScroll } from './keyboard'
import { openExternal, openableUrl, openFolderLink, ownFolderLink, ownNoteLink } from './appLinks'
import { openNoteAddress } from './itemJump'
import { controlsHelp } from './keyboardNav'
import { calm, controlsIn, isTextBox, shown, topLayer } from './layers'
import { nextBox, type Way } from './padMove'
import { settings } from './settings'
import { Store } from './store'
import { stepTextSize } from './textSize'
import { showToast } from './toast'
import { jumpFrom, jumpTo, noteInUse } from '../editor/noteJump'

/**
 * A game controller (Xbox, PlayStation, Switch, 8BitDo…)
 * =====================================================
 *
 * Its buttons are read here and turned into named actions (PadAction). Each press goes to one
 * place: what's in use on the screen and answers it (`registerPad`: flash cards being studied, a book,
 * a picture), or else the app as a whole (`general`): a ring shows the control you're on, moved
 * with the D-pad or the left stick, pressed with A, and left with B.
 *
 * - Going to a text box only puts the ring on it: the on-screen keyboard opens when it's pressed.
 * - A controller is read only while one is connected and the app is in front.
 * - Which button does what can be changed (Settings › General › Controller), kept on this device.
 */
export type PadAction = Way | 'press' | 'back' | 'more' | 'commands' | 'previous' | 'next' | 'zoomOut' | 'zoomIn' | 'help' | 'contents' | 'ends' | 'write'

/** The actions a button can be chosen for, with the button (standard layout) each has to start with. */
export const PAD_ACTIONS: { id: Exclude<PadAction, Way>; label: string; button: number }[] = [
  { id: 'press', label: 'Press, or turn the card over', button: 0 },
  { id: 'back', label: 'Back, or close', button: 1 },
  { id: 'more', label: 'Menu of what you’re on (book: bookmark, cards: shuffle)', button: 2 },
  { id: 'commands', label: 'Commands and recent notes', button: 3 },
  { id: 'previous', label: 'Previous page, note or tab', button: 4 },
  { id: 'next', label: 'Next page, note or tab', button: 5 },
  { id: 'zoomOut', label: 'Zoom out, or smaller text', button: 6 },
  { id: 'zoomIn', label: 'Zoom in, or larger text', button: 7 },
  { id: 'help', label: 'Show what the buttons do', button: 8 },
  { id: 'contents', label: 'Folders and lists (book: contents)', button: 9 },
  { id: 'ends', label: 'Bottom of the note, or back to the top', button: 10 },
  { id: 'write', label: 'Write in the note', button: 11 },
]
const WAYS: Record<number, Way> = { 12: 'up', 13: 'down', 14: 'left', 15: 'right' }

export interface PadSettings {
  off?: boolean
  speed?: 'slow' | 'fast'
  /** buttons chosen by you; the rest are as they come */
  buttons?: Partial<Record<PadAction, number>>
}

/** action → button, with your own choices. */
export function padButtons(own: PadSettings['buttons'] = settings.get().controller?.buttons): Record<string, number> {
  return Object.fromEntries(PAD_ACTIONS.map((a) => [a.id, own?.[a.id] ?? a.button]))
}

/** Give an action another button. The action that had it gets the one this leaves, so none is lost. */
export function withButton(own: PadSettings['buttons'], action: PadAction, button: number): PadSettings['buttons'] {
  const now = padButtons(own ?? {})
  const had = Object.keys(now).find((a) => now[a] === button)
  if (had && had !== action) now[had] = now[action]
  now[action] = button
  return Object.fromEntries(PAD_ACTIONS.filter((a) => now[a.id] !== a.button).map((a) => [a.id, now[a.id]]))
}

// --- which controller ------------------------------------------------------------------------

export type PadKind = 'xbox' | 'playstation' | 'nintendo' | 'other'
const NAMES: Record<PadKind, string[]> = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'Left stick (press)', 'Right stick (press)'],
  playstation: ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'L3', 'R3'],
  nintendo: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '−', '+', 'Left stick (press)', 'Right stick (press)'],
  other: [],
}
export function padKind(id: string): PadKind {
  if (/xbox|xinput|045e|8bitdo/i.test(id)) return 'xbox'
  if (/playstation|dualshock|dualsense|054c|^wireless controller/i.test(id)) return 'playstation'
  if (/nintendo|pro controller|joy-?con|057e/i.test(id)) return 'nintendo'
  return 'other'
}
export const buttonName = (kind: PadKind, i: number) => (kind === 'other' ? NAMES.xbox : NAMES[kind])[i] ?? (i === 16 ? 'Home' : `Button ${i + 1}`)

/** The connected controller, or null. */
export const controller = new Store<{ pad: { name: string; kind: PadKind } | null }>({ pad: null })

// --- who answers ------------------------------------------------------------------------------

export interface PadUser {
  /** where it is on the screen */
  el: () => Element | null
  /** Do it, and return true; false leaves it to the app. `held`: repeated while the button is down. */
  on: (action: PadAction, held: boolean) => boolean
  /** the right stick: this many pixels (`flick`: it was just pushed) */
  scroll?: (dx: number, dy: number, flick: Way | null) => boolean
}
const users: PadUser[] = []
/** Answer a controller's buttons while on screen. Returns how to stop. */
export function registerPad(user: PadUser): () => void {
  users.push(user)
  return () => void users.splice(users.indexOf(user), 1)
}

export interface PadApp {
  back: () => void
  step: (dir: 1 | -1) => void
  contents: () => void
  /** a note is on the screen, beside its list (not a phone's single screen) */
  besideList: () => boolean
}
let app: PadApp | null = null
export const setPadApp = (a: PadApp) => {
  app = a
  return () => void (app === a && (app = null))
}

const inView = (el: Element) => {
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth
}

function userFor(layer: HTMLElement | null, on: HTMLElement | null): PadUser | null {
  const here = users
    .filter((u) => {
      const el = u.el()
      return el && shown(el) && inView(el) && (!layer || layer.contains(el))
    })
    .reverse()
  const editor = noteInUse()?.closest('.editor')
  // the one you're in; else in the note last used; else the latest
  return here.find((u) => u.el()?.contains(on)) ?? here.find((u) => editor?.contains(u.el())) ?? here[0] ?? null
}

// --- the ring: the control you're on -----------------------------------------------------------

let at: HTMLElement | null = null
let ring: HTMLElement | null = null
/** the control last on in each window (and in the app), to come back to */
const lastAt = new WeakMap<Element, HTMLElement>()

function setAt(el: HTMLElement | null, held = false) {
  at = el
  const within = topLayer() ?? document.body
  if (!el) {
    lastAt.delete(within)
    return drawRing()
  }
  lastAt.set(within, el)
  const active = document.activeElement as HTMLElement | null
  // the real focus goes along (for a screen reader), but never into a text box: that opens the keyboard
  if (!isTextBox(el) && !el.closest('.ProseMirror')) el.focus({ preventScroll: true })
  else if (active !== el && active !== document.body) active?.blur()
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: held || calm() ? 'instant' : 'smooth' })
  drawRing()
}

function drawRing() {
  if (at && !at.isConnected) at = null
  const r = at && shown(at) ? at.getBoundingClientRect() : null
  if (!r?.width) return ring?.remove()
  if (!ring) {
    ring = document.createElement('div')
    ring.className = 'pad-ring'
    ring.setAttribute('aria-hidden', 'true')
  }
  if (!ring.isConnected) document.body.append(ring)
  const css = `left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px`
  if (ring.style.cssText !== css) ring.style.cssText = css
}

/** The control you're on, if it's still there and in the window on top. */
function current(layer: HTMLElement | null): HTMLElement | null {
  const ok = (el: HTMLElement | null | undefined) => (el?.isConnected && shown(el) && (!layer || layer.contains(el)) ? el : null)
  if (ok(at)) return at
  at = ok(lastAt.get(layer ?? document.body))
  return at
}

const scrolls = (el: Element, axis: 'x' | 'y') => {
  const more = axis === 'y' ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
  return more > 4 && /auto|scroll|overlay/.test(getComputedStyle(el)[axis === 'y' ? 'overflowY' : 'overflowX'])
}
function scrollerOf(el: Element | null, axis: 'x' | 'y' = 'y'): HTMLElement | null {
  for (let e = el; e; e = e.parentElement) if (scrolls(e, axis)) return e as HTMLElement
  return null
}
const noteScroller = () => {
  const used = noteInUse()
  const el = used && shown(used) ? used : document.querySelector<HTMLElement>('.note-main .editor-scroll')
  return el && shown(el) && onTop(el) && !el.closest('.editor.reading') ? el : null
}
/** What the right stick scrolls: around the control you're on; else the window on top, the note, or whatever is in the middle. */
function scrollerFor(layer: HTMLElement | null, axis: 'x' | 'y'): HTMLElement | null {
  const near = scrollerOf(current(layer), axis)
  if (near) return near
  if (!layer && noteScroller()) return axis === 'y' ? noteScroller() : null
  const box = (layer?.querySelector('[role="dialog"], .dialog') ?? layer ?? document.body).getBoundingClientRect()
  const mid = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  return scrollerOf(mid, axis) ?? (layer && scrolls(layer, axis) ? layer : null)
}

/** Not covered by something else, as far as its middle or its ends show. */
function onTop(el: Element): boolean {
  if (!document.elementFromPoint) return true
  const r = el.getBoundingClientRect()
  const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1)
  return [r.left + r.width / 2, r.left + 6, r.right - 6].some((x) => {
    const hit = document.elementFromPoint(x, y)
    return Boolean(hit && (el.contains(hit) || (hit.contains(el) && hit !== document.body && hit !== document.documentElement) || (hit as HTMLElement).closest('label')?.contains(el)))
  })
}

/** Where the ring can go: what shows, and what the list you're in still has further on. */
function targets(layer: HTMLElement | null, from: HTMLElement | null): HTMLElement[] {
  const scroller = scrollerOf(from)
  const box = scroller?.getBoundingClientRect()
  return controlsIn(layer ?? document.body).filter((el) => {
    if (el === from) return false
    const r = el.getBoundingClientRect()
    if (r.width < 4 || r.height < 4) return false
    if (box && scroller!.contains(el) && (r.bottom <= box.top + 4 || r.top >= box.bottom - 4)) return true
    return inView(el) && onTop(el)
  })
}

/** The parts of the screen that stand side by side: up and down stay in the one you're in. */
const COLUMNS =
  '.sidebar, .panel-list, .note-main, .side-note, .ask-dock, .ws-side, .ws-main, .ws-overlay, .settings-nav, .settings-pane, .book-panel, .board-column, .tl-side, .tl-chart, .flow-chart, .cook-side, .cook-tiles, .rt-contents, .rt-page'
const columnOf = (el: Element) => el.closest<HTMLElement>(COLUMNS)

/** The next control that way. Up and down: in the same column; past its end, only what's straight above or below it. */
function nextOf(from: HTMLElement, all: HTMLElement[], way: Way): HTMLElement | undefined {
  const near = (els: HTMLElement[]): HTMLElement | undefined => els[nextBox(from.getBoundingClientRect(), els.map((el) => el.getBoundingClientRect()), way)]
  const column = way === 'up' || way === 'down' ? columnOf(from) : null
  if (!column) return near(all)
  // (one can hold others: the workspace's bars are around its side panel)
  const inside = near(all.filter((el) => column.contains(el)))
  if (inside) return inside
  const c = column.getBoundingClientRect()
  return near(
    all.filter((el) => {
      const r = el.getBoundingClientRect()
      const mid = (r.left + r.right) / 2
      return !column.contains(el) && ((mid > c.left && mid < c.right) || (r.left <= c.left && r.right >= c.right))
    }),
  )
}

function first(layer: HTMLElement | null): HTMLElement | null {
  const all = targets(layer, null)
  if (layer) {
    const body = layer.querySelector('.cp-list')
    return (body && all.find((el) => body.contains(el))) ?? all.find((el) => !isClose(el) && !isTextBox(el)) ?? all[0] ?? null
  }
  const note = noteScroller()
  return (note && all.find((el) => note.contains(el))) ?? all.find((el) => el.matches('[data-row].active')) ?? all.find((el) => el.dataset.row) ?? all[0] ?? null
}

/** Onto the row that's open in the list beside the note. False when there's none. */
export function toList(part: '.panel-list' | '.panel-sidebar' = '.panel-list'): boolean {
  const panel = document.querySelector(part)
  if (!panel || !shown(panel)) return false
  const el = panel.querySelector<HTMLElement>('[data-row].active') ?? panel.querySelector<HTMLElement>('[data-row]')
  if (el) setAt(el)
  return Boolean(el)
}
export const ringIn = (selector: string) => Boolean(at?.isConnected && at.closest(selector))

// --- what the buttons do in the app -------------------------------------------------------------

const isClose = (el: Element) => {
  const name = el.getAttribute('aria-label') ?? ''
  return (/^(close|cancel)\b/i.test(name) && !/“|\btab\b/.test(name)) || /^(cancel|close|not now)$/i.test(el.textContent?.trim() ?? '')
}
function closeLayer(layer: HTMLElement) {
  if (!layer.matches('.menu')) {
    const button = controlsIn(layer).find(isClose)
    if (button) return button.click()
    if (layer.matches('.dialog-backdrop')) return layer.click()
  }
  layer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

/** Set a control's value as if by hand, so React hears of it. */
function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}
/** A slider or a list of choices: a step left or right. False: it isn't one. */
function stepValue(el: HTMLElement, by: 1 | -1, round = false): boolean {
  if (el instanceof HTMLSelectElement) {
    const n = el.options.length
    let i = el.selectedIndex
    do i = round ? (i + by + n) % n : i + by
    while (el.options[i]?.disabled && i !== el.selectedIndex)
    if (el.options[i] && i !== el.selectedIndex) setValue(el, el.options[i].value)
    return true
  }
  if (!(el instanceof HTMLInputElement) || el.type !== 'range') return false
  const [min, max] = [Number(el.min || 0), Number(el.max || 100)]
  const step = Math.max(Number(el.step) || (el.step === 'any' ? 0 : 1), (max - min) / 50)
  setValue(el, String(Math.min(max, Math.max(min, Number(el.value) + by * step))))
  // (some are only taken over once the key is let go)
  el.dispatchEvent(new KeyboardEvent('keyup', { key: by === 1 ? 'ArrowRight' : 'ArrowLeft', bubbles: true }))
  return true
}

function press(el: HTMLElement) {
  if (isTextBox(el)) {
    el.focus()
    if (/^(date|time|datetime-local|month|week)$/.test((el as HTMLInputElement).type)) {
      try {
        ;(el as HTMLInputElement).showPicker()
      } catch {
        /* only the box, then */
      }
    }
    return
  }
  if (el instanceof HTMLSelectElement) return void stepValue(el, 1, true)
  // a web link in a note is opened by a touch, not a click (editor/linkOpener.ts)
  const href = el.closest('.ProseMirror') && el.getAttribute('href')
  if (href && !href.startsWith('listen:')) {
    const url = openableUrl(href)
    const folder = url && ownFolderLink(url)
    if (folder) return openFolderLink(folder)
    const own = url && ownNoteLink(url)
    if (own) return openNoteAddress(own, el.closest<HTMLElement>('.ProseMirror')?.dataset.noteId)
    if (url) return openExternal(url)
  }
  const toNote = el.dataset.row === 'note' && !topLayer() && app?.besideList()
  el.click()
  if (toNote) {
    // the note beside the list opened: the buttons are for reading it now (B goes back to the list)
    lastAt.delete(document.body)
    el.blur()
    setAt(null)
  } else setTimeout(settle, 140)
}

/** A menu or window opened: onto its first control; one closed: back to where you were. */
function settle() {
  if (settings.get().controller?.off) return setAt(null)
  const layer = topLayer()
  if (!current(layer) && layer) setAt(first(layer))
  else drawRing()
}

function scrollBy(el: HTMLElement, dy: number, held: boolean) {
  holdCaretScroll(400)
  el.scrollBy({ top: dy, behavior: held || calm() ? 'instant' : 'smooth' })
}
const canScroll = (el: HTMLElement, by: number) => (by > 0 ? el.scrollTop < el.scrollHeight - el.clientHeight - 2 : el.scrollTop > 2)

function move(way: Way, held: boolean, layer: HTMLElement | null, user: PadUser | null) {
  const from = current(layer)
  const across = way === 'left' || way === 'right'
  const by = way === 'down' || way === 'right' ? 1 : -1
  if (!from) {
    const note = layer ? null : noteScroller()
    if (note && !across) return scrollBy(note, by * 110, held)
    if (note && way === 'left' && app?.besideList() && (toList() || toList('.panel-sidebar'))) return
    return setAt(first(layer))
  }
  if (across && stepValue(from, by)) return
  const next = nextOf(from, targets(layer, from), way)
  const scroller = scrollerOf(from)
  if (!across && scroller && canScroll(scroller, by)) {
    const box = scroller.getBoundingClientRect()
    const to = next?.getBoundingClientRect()
    // nothing more here, or it's far: read on until it comes into view
    if (!to || !scroller.contains(next ?? null) || (by > 0 ? to.top > box.bottom + 60 : to.bottom < box.top - 60)) return scrollBy(scroller, by * 110, held)
  }
  if (next) return setAt(next, held)
  // the end of a column beside what's being read: stay there
  const column = columnOf(from)
  if (!across && column && !column.contains(user?.el() ?? null)) return
  // off the edge, towards what's being read
  if (!layer && ((user && !user.el()!.contains(from)) || (way === 'right' && app?.besideList()))) {
    from.blur()
    lastAt.delete(document.body)
    setAt(null)
  }
}

function general(action: PadAction, held: boolean, layer: HTMLElement | null, user: PadUser | null) {
  const active = document.activeElement as HTMLElement | null
  switch (action) {
    case 'up':
    case 'down':
    case 'left':
    case 'right':
      return move(action, held, layer, user)
    case 'press': {
      const el = current(layer)
      return el ? press(el) : setAt(first(layer))
    }
    case 'back':
      // writing: that stops first (in a window, only in a box you went into yourself)
      if (isTextBox(active) && (!layer || at === active)) return active!.blur()
      if (layer) {
        closeLayer(layer)
        return void setTimeout(settle, 140)
      }
      return app?.back()
    case 'more': {
      const el = current(layer)
      const MENU = '.row-more, .row-menu, [aria-haspopup="menu"], [aria-label$="actions"]'
      const own = el?.matches(MENU) ? el : el?.closest('[data-row], li, .fc-deck')?.querySelector<HTMLElement>(MENU)
      const button = own ?? (layer ? null : [...document.querySelectorAll<HTMLElement>('.note-main button[aria-label="More"]')].find(shown))
      if (!button) return
      button.click()
      return void setTimeout(settle, 140)
    }
    case 'commands':
      if (layer?.querySelector('.command-palette')) return closeLayer(layer)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))
      return void setTimeout(settle, 140)
    case 'help':
      controlsHelp.set({ open: !controlsHelp.get().open })
      return void setTimeout(settle, 140)
    case 'previous':
    case 'next':
      return layer ? undefined : app?.step(action === 'next' ? 1 : -1)
    case 'zoomIn':
    case 'zoomOut':
      return stepTextSize(action === 'zoomIn' ? 1 : -1)
    case 'contents':
      return layer ? undefined : app?.contents()
    case 'ends': {
      const el = scrollerFor(layer, 'y')
      return el ? jumpTo(el, jumpFrom(el) ?? (el.scrollTop > 2 ? 'top' : 'bottom')) : undefined
    }
    case 'write': {
      const note = document.querySelector<HTMLElement>('.note-main .editor:not(.reading) .note-content')
      if (layer || !note || !shown(note)) return
      setAt(null)
      if (note.isContentEditable) note.focus()
      else showToast('This note is read only')
    }
  }
}

/** One press of a button: to what's in use, or the app. */
export function doAction(action: PadAction, held = false) {
  const layer = topLayer()
  const on = current(layer)
  const user = userFor(layer, on)
  // moving about in the lists beside it isn't turning its pages
  const elsewhere = on && !user?.el()?.contains(on) && /^(up|down|left|right|press|back|more)$/.test(action)
  if (user && !elsewhere && user.on(action, held)) return
  general(action, held, layer, user)
}
/** The ring onto (or off) something, for a part that answers the buttons itself. */
export const padFocus = (el: HTMLElement | null) => setAt(el)
/** The ring is on something in here. */
export const padIsIn = (el: Element | null) => Boolean(el && at?.isConnected && el.contains(at) && shown(at))

// --- reading the controller -----------------------------------------------------------------------

let capture: ((button: number) => void) | null = null
/** The next button pressed goes here instead (choosing a button in Settings). Returns how to stop waiting. */
export function captureButton(fn: (button: number) => void): () => void {
  capture = fn
  return () => void (capture === fn && (capture = null))
}

/** how soon a held button repeats, and how often (ms); the rest act once */
const REPEAT: Partial<Record<PadAction, [number, number]>> = { up: [380, 95], down: [380, 95], left: [380, 95], right: [380, 95], previous: [600, 350], next: [600, 350], zoomIn: [500, 250], zoomOut: [500, 250] }

const down = new Map<number, number>()
/** held since before the app was in front, or taken by a capture: counts again once let go */
const ignored = new Set<number>()
let stick: Way | null = null
let flicked: Way | null = null
let turned = { x: null as HTMLElement | null, y: null as HTMLElement | null, dx: 0, dy: 0 }
let lastFrame = 0
let frame = 0

const pads = () => [...(navigator.getGamepads?.() ?? [])].filter((p): p is Gamepad => Boolean(p?.connected))
const wayOf = (x: number, y: number, enough: number): Way | null => (Math.max(Math.abs(x), Math.abs(y)) < enough ? null : Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up')
const curve = (v: number) => (Math.abs(v) < 0.16 ? 0 : Math.sign(v) * ((Math.abs(v) - 0.16) / 0.84) ** 1.7)

/** One reading of the controller(s) at time `t` (ms). */
export function readPads(t: number) {
  const dt = Math.min(60, t - lastFrame)
  lastFrame = t
  const all = pads()
  const held = new Set<number>()
  let [lx, ly, rx, ry] = [0, 0, 0, 0]
  const further = (a: number, b = 0) => (Math.abs(b) > Math.abs(a) ? b : a)
  for (const p of all) {
    p.buttons.forEach((b, i) => (b.pressed || b.value > 0.5) && held.add(i))
    lx = further(lx, p.axes[0])
    ly = further(ly, p.axes[1])
    rx = further(rx, p.axes[2])
    ry = further(ry, p.axes[3])
  }
  // the left stick is the D-pad too
  stick = wayOf(lx, ly, 0.55) ?? (wayOf(lx, ly, 0.35) ? stick : null)
  if (stick) held.add(Number(Object.keys(WAYS).find((k) => WAYS[Number(k)] === stick)))

  for (const i of [...ignored]) if (!held.has(i)) ignored.delete(i)
  if (settings.get().controller?.off && !capture) {
    down.clear()
    if (at) setAt(null)
    return
  }
  if (document.hidden || !document.hasFocus()) {
    down.clear()
    held.forEach((i) => ignored.add(i))
    return
  }
  const actions = padButtons()
  for (const i of [...down.keys()]) if (!held.has(i)) down.delete(i)
  for (const i of held) {
    if (ignored.has(i)) continue
    const since = down.get(i)
    if (capture) {
      if (since !== undefined || WAYS[i]) continue
      const fn = capture
      capture = null
      held.forEach((h) => ignored.add(h))
      fn(i)
      return
    }
    const action = WAYS[i] ?? (Object.keys(actions).find((a) => actions[a] === i) as PadAction | undefined)
    if (!action) continue
    const repeat = REPEAT[action]
    if (since === undefined) {
      down.set(i, t + (repeat?.[0] ?? Infinity))
      stayAwake(t)
      doAction(action)
    } else if (repeat && t >= since) {
      down.set(i, t + repeat[1])
      doAction(action, true)
    }
  }

  // the right stick scrolls, further over: faster
  const [x, y] = [curve(rx), curve(ry)]
  const flick = wayOf(rx, ry, 0.6)
  const pushed = flick && !flicked ? flick : null
  flicked = flick ?? (wayOf(rx, ry, 0.3) ? flicked : null)
  if (!x && !y) turned = { x: null, y: null, dx: 0, dy: 0 }
  else if (!capture) {
    const px = (settings.get().controller?.speed === 'slow' ? 0.7 : settings.get().controller?.speed === 'fast' ? 2.8 : 1.5) * dt
    const layer = topLayer()
    const user = userFor(layer, current(layer))
    if (pushed) stayAwake(t)
    if (!user?.scroll?.(x * px, y * px, pushed)) {
      for (const [axis, by] of [['x', x], ['y', y]] as const) {
        if (!by) continue
        const el = (turned[axis] = turned[axis]?.isConnected ? turned[axis] : scrollerFor(layer, axis))
        // (whole pixels, the rest kept for the next time)
        const rest = axis === 'x' ? 'dx' : 'dy'
        const sum = turned[rest] + by * px
        const whole = Math.trunc(sum)
        turned[rest] = sum - whole
        holdCaretScroll(100)
        el?.scrollBy({ [axis === 'x' ? 'left' : 'top']: whole, behavior: 'instant' })
      }
    }
  }
  drawRing()
}

/** The screen stays on for a while after a press: reading with a controller, nothing touches it. */
let lock: { release: () => Promise<void> } | null = null
let lockTimer: ReturnType<typeof setTimeout> | undefined
let lockedAt = -Infinity
function stayAwake(t: number) {
  if (t - lockedAt < 20_000) return
  lockedAt = t
  clearTimeout(lockTimer)
  lockTimer = setTimeout(() => {
    void lock?.release().catch(() => undefined)
    lock = null
  }, 6 * 60_000)
  const wake = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<NonNullable<typeof lock>> } }).wakeLock
  void wake?.request('screen').then(
    (l) => {
      const old = lock
      lock = l
      void old?.release().catch(() => undefined)
    },
    () => undefined,
  )
}

export function startController(): () => void {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return () => undefined
  const loop = (t: number) => {
    readPads(t)
    frame = requestAnimationFrame(loop)
  }
  const look = (e?: GamepadEvent) => {
    const now = pads()
    const pad = e?.type === 'gamepadconnected' ? e.gamepad : now[0]
    const was = controller.get().pad
    if (!now.length || !pad) {
      cancelAnimationFrame(frame)
      frame = 0
      down.clear()
      setAt(null)
      if (was) controller.set({ pad: null })
      return
    }
    // the press that woke it only says hello
    for (const p of now) p.buttons.forEach((b, i) => b.pressed && !down.has(i) && ignored.add(i))
    const kind = padKind(pad.id)
    controller.set({ pad: { name: pad.id.replace(/\s*\((STANDARD|Vendor).*$/i, '').trim() || 'Controller', kind } })
    if (!frame) frame = requestAnimationFrame(loop)
    if (e && !was && !settings.get().controller?.off) showToast(`Controller connected. The ${buttonName(kind, padButtons().help)} button shows what they all do.`)
  }
  // a finger, the mouse or Tab takes over: the ring goes
  const other = (e: Event) => {
    if (!at || !e.isTrusted || (e instanceof KeyboardEvent && e.key !== 'Tab')) return
    lastAt.delete(document.body)
    setAt(null)
  }
  window.addEventListener('gamepadconnected', look)
  window.addEventListener('gamepaddisconnected', look)
  window.addEventListener('pointerdown', other, true)
  window.addEventListener('keydown', other, true)
  look()
  return () => {
    cancelAnimationFrame(frame)
    frame = 0
    window.removeEventListener('gamepadconnected', look)
    window.removeEventListener('gamepaddisconnected', look)
    window.removeEventListener('pointerdown', other, true)
    window.removeEventListener('keydown', other, true)
    setAt(null)
  }
}
