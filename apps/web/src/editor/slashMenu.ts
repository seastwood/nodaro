import type { Editor, EditorEvents } from '@tiptap/core'
import { Fragment } from '@tiptap/pm/model'
import type * as Y from 'yjs'
import type { Command } from '../lib/commands'
import { settings } from '../lib/settings'
import { featuresOff } from '../lib/features'
import { getWorkspace, noteDetails } from '../lib/workspace'
import { encryptedFolder } from '../lib/newItem'
import { copyPiece } from '../lib/templates'
import { noteContent } from '../lib/printNote'
import { showToast } from '../lib/toast'
import { pastePiece } from './blockClipboard'

const insertions = new Set(['drawing', 'canvas', 'sprite', 'scan', 'table', 'formula', 'diagram', 'model3d', 'make-picture', 'flashcards', 'quiz', 'lesson', 'tracker', 'link'])

export function slashMenu(editor: Editor, commands: Command[], target: string, doc: Y.Doc) {
  const dom = editor.view.dom
  const menu = document.createElement('div')
  menu.className = 'menu slash-menu'
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-label', 'Insert')
  menu.onmousedown = (e) => e.preventDefault()
  let start = -1
  let active = 0
  let items: { label: string; run: () => void }[] = []
  const close = () => {
    menu.remove()
    start = -1
    items = []
  }
  const position = () => {
    if (!menu.isConnected) return
    const rect = editor.view.coordsAtPos(editor.state.selection.from)
    const v = window.visualViewport
    const top = v?.offsetTop ?? 0
    const bottom = top + (v?.height ?? innerHeight)
    const above = rect.top - top > bottom - rect.bottom
    menu.style.maxHeight = Math.min(300, Math.max(48, (above ? rect.top - top : bottom - rect.bottom) - 16)) + 'px'
    menu.style.left = Math.max(6, Math.min(rect.left, innerWidth - menu.offsetWidth - 6)) + 'px'
    menu.style.top = (above ? rect.top - menu.offsetHeight - 5 : rect.bottom + 5) + 'px'
  }
  const select = (index: number) => {
    active = (index + items.length) % items.length
    Array.from(menu.children).forEach((el, i) => {
      const on = i === active
      ;(el as HTMLElement).style.background = on ? 'var(--hover)' : ''
      if (on) el.scrollIntoView({ block: 'nearest' })
    })
  }
  const update = ({ transaction }: EditorEvents['transaction']) => {
    if (!transaction.docChanged) {
      if (transaction.selectionSet) close()
      return
    }
    if (start < 0 && editor.state.selection.$from.nodeBefore?.text?.endsWith('/') !== true) return
    const { $from, empty, from } = editor.state.selection
    if (!empty || !editor.isFocused || !editor.isEditable || settings.get().slashMenu === false || $from.parent.type.spec.code || editor.isActive('code')) return close()
    const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 52), $from.parentOffset, '', '\ufffc')
    const match = /(?:^|\s)\/([^\s/]{0,48})$/.exec(before)
    if (!match) return close()
    const query = match[1].toLowerCase()
    const at = from - query.length - 1
    if (at !== start && query) return close()
    start = at
    const off = featuresOff.get().off
    const folder = encryptedFolder(noteDetails(target)?.folderId ?? null)
    const pieces = getWorkspace().notes.filter(n => {
      if (!n.template || !n.piece || n.trashedAt || n.id === target) return false
      const sealed = n.sealedMeta?.k ?? encryptedFolder(n.folderId)
      return !sealed || sealed === folder
    })
    items = [
      ...commands.filter(c => (insertions.has(c.id) || c.id.startsWith('style-') || c.id.startsWith('box-') || c.id.startsWith('slide-')) && (!c.feature || !off.includes(c.feature))).map(c => ({
        label: c.label.replace(/^(Style: |Add |Insert )/, ''),
        keywords: c.keywords,
        run: () => {
          close()
          editor.commands.deleteRange({ from: at, to: from })
          c.run()
        },
      })),
      ...pieces.map(n => ({
        label: n.title || 'Untitled piece',
        keywords: 'piece of text',
        run: () => {
          close()
          const state = editor.state
          void copyPiece(n.id, target, copy => {
            if (editor.isDestroyed || !editor.isEditable || !editor.state.doc.eq(state.doc) || !editor.state.selection.eq(state.selection))
              throw new Error('The note changed. Choose the piece again.')
            pastePiece(editor.view, copy, doc, Fragment.fromJSON(editor.schema, noteContent(copy)), at)
            editor.commands.focus()
          }).catch((e: Error) => showToast(e.message))
        },
      })),
    ].filter(i => (i.label + ' ' + (i.keywords ?? '')).toLowerCase().includes(query))
      .sort((a,b) => Number(b.label.toLowerCase().startsWith(query)) - Number(a.label.toLowerCase().startsWith(query)))
    if (!items.length) return menu.remove()
    menu.replaceChildren(...items.map(item => {
      const button = document.createElement('button')
      button.setAttribute('role', 'menuitem')
      button.textContent = item.label
      button.onclick = item.run
      return button
    }))
    document.body.append(menu)
    position()
    select(0)
  }
  const key = (e: KeyboardEvent) => {
    if (start < 0 || e.isComposing) return
    if (e.key === 'Escape') close()
    else if (!items.length) return
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') select(active + (e.key === 'ArrowDown' ? 1 : -1))
    else if (e.key === 'Enter') items[active].run()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  editor.on('transaction', update)
  editor.on('blur', close)
  dom.addEventListener('keydown', key, true)
  dom.addEventListener('pointerdown', close)
  window.visualViewport?.addEventListener('resize', position)
  window.addEventListener('scroll', position, true)
  return () => {
    close()
    editor.off('transaction', update)
    editor.off('blur', close)
    dom.removeEventListener('keydown', key, true)
    dom.removeEventListener('pointerdown', close)
    window.visualViewport?.removeEventListener('resize', position)
    window.removeEventListener('scroll', position, true)
  }
}
