/**
 * What's on top: the menu or window that keys and a controller's buttons belong to, if one is open
 * over the app (used by lib/keyboardNav.ts and lib/controller.ts).
 */
const LAYERS =
  '.menu.floating, .dialog-backdrop, .settings-page, .image-viewer, .file-viewer, .canvas-editor, .cook-mode, .cook-zoom-backdrop, .read-through, .present, .video-scenes, .board, .ws-sheet, .terminal-overlay, .ws-overlay:not(.ws-docked)'

const zOf = (el: Element) => Number(getComputedStyle(el).zIndex) || 0

export function topLayer(): HTMLElement | null {
  let top: HTMLElement | null = null
  for (const el of document.querySelectorAll<HTMLElement>(LAYERS)) {
    if (!shown(el)) continue
    // (one inside another is over it; else the higher one, or the later one)
    if (!top || top.contains(el) || zOf(el) >= zOf(top)) top = el
  }
  return top
}

/** Drawn at all (not hidden, nor in something hidden or switched off). */
export function shown(el: Element): boolean {
  if (el.closest('[inert]')) return false
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true })
  for (let at: Element | null = el; at; at = at.parentElement) {
    const s = getComputedStyle(at)
    if (s.display === 'none' || s.visibility === 'hidden') return false
  }
  return true
}

/** A box to write in: going to it with a controller mustn't open the on-screen keyboard. */
export function isTextBox(el: Element | null): boolean {
  if (!el) return false
  if (el instanceof HTMLElement && el.isContentEditable) return true
  if (el instanceof HTMLInputElement) return !/^(checkbox|radio|range|button|submit|reset|color|file|image)$/.test(el.type)
  return el instanceof HTMLTextAreaElement
}

const CONTROLS = 'a[href], button, input, select, textarea, summary, [tabindex]'
/** Everything in `root` that can be pressed or filled in, in order. */
export function controlsIn(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !el.closest('[aria-hidden="true"]') && !el.classList.contains('note-content') && shown(el),
  )
}

export const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
