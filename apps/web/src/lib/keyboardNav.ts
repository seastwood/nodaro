import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { controlsIn, isTextBox, shown, topLayer } from './layers'
import { Store } from './store'

/**
 * The app without a mouse: rows that can be reached and pressed, the arrow keys in lists and menus,
 * F6 from one part of the screen to the next, and Tab staying in the window that's open.
 * What the keys do is listed in components/ControlsHelp.tsx.
 */

/** "Keyboard and controller" (the ? key) is showing */
export const controlsHelp = new Store<{ open: boolean }>({ open: false })

/** What a screen reader is told about a row. */
export interface RowSays {
  /**
   * 'button' (as it comes): a row with nothing else to press in it.
   * 'row': one that holds buttons or a checkbox, which a button would hide. Its list is a `role="grid"`, and what's in it is in `role="gridcell"`s.
   * 'treeitem': a folder in the `role="tree"`.
   */
  role?: 'button' | 'row' | 'treeitem'
  /** its name, when what's in it would say too much (its buttons' names as well) */
  label?: string
  /** a tree: how deep it is (from 1), and whether it's open (undefined: nothing in it) */
  level?: number
  open?: boolean
  /** ticked, while choosing several */
  selected?: boolean
}

/** For a row that's clicked to open something: Tab reaches it, Enter or space opens it, a screen reader knows what it is. */
export const row = (kind: 'note' | 'folder' | 'item' = 'item', says: RowSays = {}) => ({
  tabIndex: 0,
  'data-row': kind,
  role: says.role ?? 'button',
  'aria-label': says.label,
  'aria-level': says.level,
  'aria-expanded': says.open,
  'aria-selected': says.selected,
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ') || e.metaKey || e.ctrlKey || e.altKey) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.click()
  },
})

let keys = false
/** The keyboard was used last, not a finger or the mouse. */
export const byKeyboard = () => keys

const PARTS = '.panel-sidebar, .panel-list, .phone-search, .note-main, .side-note, .ask-dock, .phone-nav'

/** To the next part of the screen: the folders, the notes, the note, the chat. */
function nextPart(dir: 1 | -1) {
  const parts = [...document.querySelectorAll<HTMLElement>(PARTS)].filter(shown)
  if (!parts.length) return
  const active = document.activeElement
  let at = parts.findIndex((p) => p.contains(active))
  if (at < 0) at = parts.findIndex((p) => p.matches('.note-main'))
  const to = parts[(at + dir + parts.length) % parts.length]
  // a book, or a note: its text, not its buttons
  if (to.querySelector('.editor.reading')) return (active as HTMLElement | null)?.blur()
  const target = to.querySelector<HTMLElement>('.note-content') ?? to.querySelector<HTMLElement>('[data-row].active') ?? controlsIn(to).find((c) => c.dataset.row) ?? controlsIn(to)[0]
  target?.focus()
}

/** From one row to the next (or the first, or the last) in the same list. */
function moveInRows(from: HTMLElement, to: 1 | -1 | 'first' | 'last') {
  const list = from.closest('.panel, .phone-search, .dialog, .board, nav') ?? document.body
  const rows = [...list.querySelectorAll<HTMLElement>('[data-row]')].filter(shown)
  const next = to === 'first' ? rows[0] : to === 'last' ? rows[rows.length - 1] : rows[rows.indexOf(from) + to]
  next?.focus()
}

/** In the folders: into an open one, or out to the one this is in. */
function moveInTree(from: HTMLElement, into: boolean) {
  const rows = [...(from.closest('[role="tree"]')?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])].filter(shown)
  const level = (el?: HTMLElement) => Number(el?.getAttribute('aria-level'))
  const at = rows.indexOf(from)
  if (!into) rows.slice(0, at).reverse().find((r) => level(r) < level(from))?.focus()
  else if (level(rows[at + 1]) > level(from)) rows[at + 1].focus()
}

function moveInMenu(menu: HTMLElement, key: string) {
  const items = controlsIn(menu)
  const at = items.indexOf(document.activeElement as HTMLElement)
  const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1 : key === 'ArrowDown' ? (at + 1) % items.length : (at < 0 ? items.length : at + items.length) - 1
  items[next % items.length]?.focus()
}

/** where the focus was before it went into the window that's open */
let before: HTMLElement | null = null

function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return
  const active = document.activeElement as HTMLElement | null
  const typing = isTextBox(active)
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey
  // writing: only F6 and Tab are looked at. Finding what's on top goes through the whole page, too slow for every letter
  if (typing && e.key !== 'F6' && e.key !== 'Tab') return
  const layer = topLayer()

  if (e.key === 'F6' && plain && !layer) {
    e.preventDefault()
    return nextPart(e.shiftKey ? -1 : 1)
  }
  if (e.key === '?' && plain && !typing && active?.tagName !== 'IFRAME') {
    e.preventDefault()
    return controlsHelp.set({ open: !controlsHelp.get().open })
  }
  if (e.key === 'Tab' && plain) {
    // (Tab indents in a note, and belongs to the shell in a terminal)
    if (active?.closest('.xterm, .cm-editor') || (typing && !layer?.contains(active))) return
    if (!layer) {
      // a window has closed: on from where you were
      if (active === document.body && before?.isConnected && shown(before)) {
        e.preventDefault()
        before.focus()
      }
      before = null
      return
    }
    const all = controlsIn(layer)
    if (!all.length) return
    const inside = layer.contains(active)
    if (!inside) before = active === document.body ? null : active
    const edge = e.shiftKey ? all[0] : all[all.length - 1]
    if (inside && active !== edge) return
    e.preventDefault()
    ;(e.shiftKey ? all[all.length - 1] : all[0]).focus()
    return
  }
  if (!plain || e.shiftKey || typing) return
  const arrow = e.key === 'ArrowDown' || e.key === 'ArrowUp'
  if (layer?.matches('.menu')) {
    if (!arrow && e.key !== 'Home' && e.key !== 'End') return
    if (active instanceof HTMLSelectElement || (active as HTMLInputElement | null)?.type === 'range') return
    e.preventDefault()
    return moveInMenu(layer, e.key)
  }
  if (!active?.dataset.row) return
  if (arrow || e.key === 'Home' || e.key === 'End') {
    e.preventDefault()
    return moveInRows(active, e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : e.key === 'Home' ? 'first' : 'last')
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    // folders open and close; from a note in the list, into the note (a book's arrows turn its pages again)
    const fold = active.querySelector<HTMLElement>(`:scope > .twisty[aria-label="${e.key === 'ArrowRight' ? 'Expand' : 'Collapse'}"]`)
    if (fold && shown(fold)) (e.preventDefault(), fold.click())
    else if (active.getAttribute('role') === 'treeitem') (e.preventDefault(), moveInTree(active, e.key === 'ArrowRight'))
    else if (e.key === 'ArrowRight' && active.dataset.row === 'note') (e.preventDefault(), active.blur())
  }
}

export function startKeyboardNav(): () => void {
  const pressed = () => {
    keys = true
  }
  const touched = () => {
    keys = false
  }
  // a row clicked with a mouse or a finger doesn't keep the focus: the keys go to the note, as before
  const clicked = (e: MouseEvent) => {
    const active = document.activeElement as HTMLElement | null
    if (e.detail > 0 && active?.dataset.row) active.blur()
  }
  window.addEventListener('keydown', pressed, true)
  window.addEventListener('pointerdown', touched, true)
  window.addEventListener('click', clicked, true)
  window.addEventListener('keydown', onKey)
  return () => {
    window.removeEventListener('keydown', pressed, true)
    window.removeEventListener('pointerdown', touched, true)
    window.removeEventListener('click', clicked, true)
    window.removeEventListener('keydown', onKey)
  }
}
