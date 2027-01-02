import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { openExternal, openableUrl, openFolderLink, ownFolderLink, ownNoteLink } from '../lib/appLinks'
import { openNoteAddress } from '../lib/itemJump'
import { playListenLink } from '../lib/replay'
import { showToast } from '../lib/toast'

/**
 * Tap or click a link in a note to open it (Safari / a new tab). A drag that
 * selects text, or a long press for the menu, doesn't open it; neither does
 * a tap with Shift (to put the cursor there and edit the link's text).
 * An address of your own Nodaro (also one it no longer has) opens here, at that note or to-do (with Ctrl or ⌘: in a new tab, like the others).
 */
export const LinkOpener = Extension.create<{ noteId?: string }>({
  name: 'linkOpener',
  addOptions: () => ({}),
  addProseMirrorPlugins() {
    const { noteId } = this.options
    let down: { x: number; y: number; t: number; href: string } | null = null
    const linkAt = (target: EventTarget | null) => {
      const a = (target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || !a.closest('.ProseMirror')) return null
      const href = a.getAttribute('href') ?? ''
      // a meeting note's ▶ link: plays its recording from there
      return href.startsWith('listen:') ? href : openableUrl(href)
    }
    const isListen = (href: string | null) => Boolean(href?.startsWith('listen:'))
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            pointerdown: (_view, e) => {
              const href = e.button === 0 && !e.shiftKey ? linkAt(e.target) : null
              down = href ? { x: e.clientX, y: e.clientY, t: Date.now(), href } : null
              // a ▶ link is a button, not text to edit: no cursor there
              if (isListen(href) && e.pointerType !== 'touch') e.preventDefault()
              return false
            },
            pointerup: (_view, e) => {
              const d = down
              down = null
              if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8 || Date.now() - d.t > 600) return false
              if (linkAt(e.target) !== d.href) return false
              // the end of this touch would still place the cursor, and bring up the keyboard. (Listened for on what
              // was touched: it may be off the page by then, the other note open in its place)
              if (e.pointerType === 'touch') e.target?.addEventListener('touchend', (t) => t.cancelable && t.preventDefault(), { once: true })
              if (isListen(d.href)) {
                e.preventDefault()
                playListenLink(d.href, showToast)
                return true
              }
              const folder = e.metaKey || e.ctrlKey ? null : ownFolderLink(d.href)
              if (folder) {
                openFolderLink(folder)
                return true
              }
              const own = e.metaKey || e.ctrlKey ? null : ownNoteLink(d.href)
              if (own) openNoteAddress(own, noteId)
              else openExternal(d.href)
              return false
            },
            // the browser's own link following stays off (it would replace the app)
            click: (_view, e) => {
              const href = linkAt(e.target)
              if (href) e.preventDefault()
              // Keyboard activation has no pointer events.
              const folder = href && e.detail === 0 && !e.shiftKey && !e.altKey && ownFolderLink(href)
              if (folder) {
                if (e.metaKey || e.ctrlKey) openExternal(href)
                else openFolderLink(folder)
                return true
              }
              return isListen(href)
            },
          },
        },
      }),
    ]
  },
})
