import { Node, mergeAttributes } from '@tiptap/core'
import { stopAllButNoteDrag } from '../lib/noteDrag'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { Plugin } from '@tiptap/pm/state'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, FileText, ListChecks, Plus, SquareCheck } from 'lucide-react'
import * as Y from 'yjs'
import { createNote, getContent, noteDocName, type NoteData } from '@nodaro/core'
import { useWorkspace, workspaceDoc, useNoteDetails } from '../lib/workspace'
import { sync } from '../lib/sync'
import { NoteIcon } from '../components/NoteIcon'
import { FooterList } from '../components/FooterList'
import { itemLinkLabel, savedWords, searchTodos, todoId, useLiveItem, type FoundTodo } from '../lib/liveItems'
import type { Passage } from '../lib/books'
import { pageOf } from '../lib/fileViewer'
import { canOpenBeside, openBeside, openInNewTab } from '../lib/noteTabs'

/**
 * Links between notes
 * ===================
 *
 * A link is an inline chip holding the target note's id; it always shows the
 * note's current title. One to a single to-do shows that to-do's current text,
 * and a tick once it's done; one to a passage in a book opens the book there. Typing "[[" opens a picker to choose a note or a
 * to-do, or create the note. The note list remembers who links to whom, for "Linked from".
 */

export interface NoteLinkOptions {
  /**
   * open the note – at this text, when the link points into it (a rule: "G206"), or at this to-do (its id);
   * `passage`: a place in the book in it; `resultSource`: an older result note's "Written by … for [[note]]", which means the to-do in it
   */
  onOpen: (noteId: string, find?: string, item?: string, resultSource?: boolean, passage?: Passage) => void
  /** "[[" was typed: the range covers both brackets */
  onTrigger: (range: { from: number; to: number }) => void
}

/** Is this link the end of an older result note's "Written by … for [[note]]"? (Newer ones link the to-do itself.) */
function isResultSource({ editor, getPos }: Pick<ReactNodeViewProps, 'editor' | 'getPos'>): boolean {
  const pos = getPos()
  if (typeof pos !== 'number') return false
  const $pos = editor.state.doc.resolve(pos)
  return /^Written by .+ for\s*$/.test($pos.parent.textBetween(0, $pos.parentOffset, '', '\ufffc'))
}

const LinkPreview = lazy(() => import('./LinkPreview'))

function NoteLinkView({ updateAttributes, node, extension, editor, getPos }: ReactNodeViewProps) {
  const id = node.attrs.noteId as string
  const note = useNoteDetails(id, 'openNotes')
  // in a locked folder: not listed, but still there (opening it asks for the password)
  const any = useNoteDetails(id, 'allNotes')
  const hidden = note ? undefined : any
  const title = note?.title || (node.attrs.title as string) || (hidden ? 'Locked note' : 'Untitled')
  // its own words (an imported page's "see G206", "installing it"), else the note's title
  const saved = (node.attrs.label as string) || title
  // a link to one to-do in the note (lib/itemJump.ts), shown as the to-do is now
  const item = (node.attrs.item as string) || undefined
  // a link to a place in the book in that note (lib/itemJump.ts)
  const passage = node.attrs.book && node.attrs.place ? { book: node.attrs.book as string, cfi: node.attrs.place as string } : undefined
  // …or to a page of a PDF in it
  const page = passage ? pageOf(passage.cfi) : null
  const button = useRef<HTMLButtonElement>(null)
  const now = useLiveItem(id, item, button)
  const label = item ? itemLinkLabel(node.attrs.label, node.attrs.auto as boolean | null, now) || title : saved
  // (a to-do outlives the note it was in: its link is looked up when it's tapped)
  const gone = !item && (note ?? hidden)?.trashedAt !== null
  // opened on the tap itself: on iPhone / iPad the first tap in a note can go to the note (the cursor,
  // the keyboard) and the click never come – then the link took two taps
  const start = useRef<{ x: number; y: number } | null>(null)
  const openedAt = useRef(0)
  // With no book, place can identify an included section. Keep only the
  // occurrence number alongside find, never the rendered content.
  const eligible = !item && !passage && !gone && !!note
  const occurrence = /^include:(\d+)$/.exec(node.attrs.place || '')
  const included = eligible && !!occurrence
  const [preview, setPreview] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const held = useRef(false)
  const cancel = () => clearTimeout(timer.current)
  useEffect(() => cancel, [id])
  const close = () => {
    cancel()
    setPreview(false)
  }
  const leave = () => {
    cancel()
    timer.current = setTimeout(close, 300)
  }
  const wait = (touch: boolean) => {
    cancel()
    if (eligible)
      timer.current = setTimeout(
        () => {
          held.current = touch
          setPreview(true)
        },
        touch ? 500 : 350
      )
  }
  const open = () => {
    close()
    if (gone || Date.now() - openedAt.current < 700) return
    openedAt.current = Date.now()
    ;(extension.options as NoteLinkOptions).onOpen(
      id,
      (node.attrs.find as string) || undefined,
      item,
      !item && !passage && isResultSource({ editor, getPos }),
      passage
    )
  }
  return (
    <NodeViewWrapper as="span" className={`note-link${item ? ' item-link' : ''}${now?.done ? ' done' : ''}${gone ? ' gone' : ''}`} contentEditable={false}>
      <button
        ref={button}
        type="button"
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') wait(false)
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') leave()
        }}
        onContextMenu={(e) => {
          if (eligible && start.current) e.preventDefault()
        }}
        onPointerMove={(e) => {
          const s = start.current
          if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) >= 10) {
            cancel()
            start.current = null
          }
        }}
        onPointerDown={(e) => {
          held.current = false
          if (e.pointerType !== 'mouse') wait(true)
          start.current = { x: e.clientX, y: e.clientY }
          // a finger: don't let the note take the tap (focus, keyboard)
          if (e.pointerType !== 'mouse') e.preventDefault()
        }}
        onPointerUp={(e) => {
          cancel()
          const s0 = start.current
          start.current = null
          if (e.pointerType === 'mouse' || !s0 || Math.hypot(e.clientX - s0.x, e.clientY - s0.y) >= 10) return
          // the end of this touch would still put the cursor in the note, and open the keyboard. (Listened
          // for on the button itself: it may be off the page by then, the other note open in its place)
          if (e.pointerType === 'touch') e.currentTarget.addEventListener('touchend', (t) => t.cancelable && t.preventDefault(), { once: true })
          if (!held.current) open()
        }}
        onPointerCancel={() => {
          cancel()
          start.current = null
        }}
        onKeyDown={() => { held.current = false }}
        onClick={(e) => {
          if (held.current) { held.current = false; return }
          // ⌘ / Ctrl-click: in a new tab; shift-click: side by side (lib/noteTabs)
          if (!gone && !item && !passage && (e.metaKey || e.ctrlKey)) return openInNewTab(id)
          if (!gone && !item && !passage && e.shiftKey && canOpenBeside()) return openBeside(id)
          open()
        }}
        onAuxClick={(e) => {
          if (e.button !== 1 || gone || item || passage) return
          e.preventDefault()
          openInNewTab(id)
        }}
        title={
          eligible
            ? undefined
            : gone
            ? 'This note was deleted'
            : item
            ? now?.done
              ? 'Done – go to this to-do, wherever it is now'
              : 'Go to this to-do, wherever it is now'
            : page
            ? `Open the file at page ${page}`
            : passage
            ? 'Open the book at this passage'
            : `Open “${title}” (⌘-click: new tab${canOpenBeside() ? ', shift-click: side by side' : ''})`
        }
      >
        {item ? (
          now?.done ? (
            <SquareCheck size={13} aria-label="Done" />
          ) : (
            <ListChecks size={13} />
          )
        ) : page ? (
          <FileText size={13} />
        ) : passage ? (
          <BookOpen size={13} />
        ) : (
          <NoteIcon note={note} size={13} />
        )}
        {label}
      </button>
      {eligible && (preview || included) && (
        <Suspense fallback={null}>
          <LinkPreview
            key={id}
            id={id}
            anchor={button}
            find={node.attrs.find || ''}
            occurrence={Number(occurrence?.[1] ?? 0)}
            included={included}
            preview={preview}
            close={close}
            leave={leave}
            stay={cancel}
            change={
              editor.isEditable
                ? (include, find, index) => {
                    close()
                    updateAttributes({ place: include ? `include:${index}` : '', find })
                  }
                : undefined
            }
          />
        </Suspense>
      )}
    </NodeViewWrapper>
  )
}

export const NoteLink = Node.create<NoteLinkOptions>({
  name: 'noteLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return { onOpen: () => undefined, onTrigger: () => undefined }
  },

  addAttributes() {
    // label: the link's own words (shown instead of the note's title); find: where in the note it points;
    // item: the one to-do in it it points to (its aiId); auto: the label is that to-do's text, not words of its own (null: a link from before this was kept);
    // book, place: the passage in the book in it it points to (lib/books.ts: bookKey, and a CFI), or the page of a PDF in it (lib/fileViewer.ts: pagePlace)
    // (words are read as they are: without this, pasting makes a heading “2025” the number 2025)
    const words = (name: string) => ({ default: '', parseHTML: (el: HTMLElement) => el.getAttribute(name) })
    return { noteId: { default: null }, title: words('title'), label: words('label'), find: words('find'), item: { default: '' }, auto: { default: null }, book: { default: '' }, place: { default: '' } }
  },

  parseHTML() {
    return [{ tag: 'span[data-note-link]', getAttrs: (el) => ({ noteId: (el as HTMLElement).dataset.noteLink, title: (el as HTMLElement).textContent }) }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-note-link': node.attrs.noteId }), node.attrs.label || node.attrs.title || 'note']
  },

  renderText({ node }) {
    return node.attrs.label && node.attrs.label !== node.attrs.title ? `[[${node.attrs.title || 'note'}|${node.attrs.label}]]` : `[[${node.attrs.title || 'note'}]]`
  },

  addNodeView() {
    return ReactNodeViewRenderer(NoteLinkView, { as: 'span', stopEvent: stopAllButNoteDrag })
  },

  addProseMirrorPlugins() {
    const opts = this.options
    return [
      new Plugin({
        props: {
          handleTextInput: (view, from, _to, text) => {
            if (text !== '[') return false
            const before = view.state.doc.textBetween(Math.max(0, from - 1), from, '', '')
            if (before === '[') setTimeout(() => opts.onTrigger({ from: from - 1, to: from + 1 }))
            return false
          },
        },
      }),
    ]
  },
})

/** Make a new note whose first line is `title` (for links to notes that don't exist yet). */
async function createTitledNote(title: string): Promise<string> {
  const id = createNote(workspaceDoc, { title })
  const { handle, close } = sync.open(noteDocName(id))
  try {
    await handle.loaded
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText(title)])
    getContent(handle.doc).insert(0, [p])
  } finally {
    close()
  }
  return id
}

/** What was picked: a note, or a to-do in it (`item`; `find`: a to-do that can't have an id, found by its words). */
export interface Picked {
  id: string
  title: string
  label?: string
  item?: string
  find?: string
}

/** The note and to-do picker shown for "[[" (or ⋯ › Link to note…). */
export function LinkPicker({
  currentNoteId,
  at,
  onPick,
  onClose,
}: {
  currentNoteId: string
  /** the cursor: left edge, bottom and top (viewport coordinates) */
  at: { x: number; y: number; top: number }
  onPick: (picked: Picked) => void
  onClose: () => void
}) {
  const ws = useWorkspace()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  // to-dos with those words, wherever they are (from the server)
  const [todos, setTodos] = useState<FoundTodo[]>([])
  useEffect(() => {
    setTodos([])
    if (q.trim().length < 2) return
    let stale = false
    const t = setTimeout(() => void searchTodos(q).then((found) => !stale && setTodos(found)), 180)
    return () => {
      stale = true
      clearTimeout(t)
    }
  }, [q])
  // closed while a to-do was being given its id, or a note made: nothing is put in
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])
  const busy = useRef(false)
  const matches: NoteData[] = useMemo(() => {
    const query = q.trim().toLocaleLowerCase()
    return ws.notes
      .filter((n) => !n.trashedAt && !n.template && n.id !== currentNoteId && (!query || (n.title || 'untitled').toLocaleLowerCase().includes(query)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 8)
  }, [ws.notes, q, currentNoteId])
  const canCreate = q.trim() && !matches.some((n) => n.title.toLocaleLowerCase() === q.trim().toLocaleLowerCase())
  // (to-dos come last: they arrive a moment later, and mustn't move what Enter is about to choose)
  const todosAt = matches.length + (canCreate ? 1 : 0)
  const total = todosAt + todos.length
  const choose = async (i: number) => {
    if (busy.current) return
    if (i < matches.length) return onPick({ id: matches[i].id, title: matches[i].title })
    busy.current = true
    try {
      let picked: Picked
      if (i < todosAt) picked = { id: await createTitledNote(q.trim()), title: q.trim() }
      else if (todos[i - todosAt]) {
        const t = todos[i - todosAt]
        const item = await todoId(t)
        // (`find` is only for a read-only note or a to-do that changed: it needs the words)
        const words = savedWords(t.noteId, t.label, t.title)
        picked = { id: t.noteId, ...words, ...(item ? { item } : words.title ? { find: t.label.replace(/…$/, '') } : { label: '' }) }
      } else return
      if (open.current) onPick(picked)
    } finally {
      busy.current = false
    }
  }
  // Below the cursor if it fits in what's visible above the on-screen
  // keyboard, otherwise above the cursor.
  const [viewport, setViewport] = useState(() => visibleArea())
  useEffect(() => {
    const vv = window.visualViewport
    const update = () => setViewport(visibleArea())
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)
    return () => {
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
    }
  }, [])
  const height = Math.min(330, viewport.bottom - viewport.top - 16)
  const below = at.y + 8 + height <= viewport.bottom - 8
  const left = Math.max(8, Math.min(at.x, window.innerWidth - 320))
  // above: pin its bottom edge just over the cursor line, whatever its height
  const style = below
    ? { left, top: at.y + 8, maxHeight: height }
    : { left, bottom: window.innerHeight - (at.top - 8), maxHeight: Math.min(height, at.top - 8 - (viewport.top + 8)) }
  return (
    <>
      <div className="picker-backdrop" onPointerDown={onClose} />
      <div className="link-picker" style={style} role="dialog" aria-label="Link to a note or to-do">
        <input
          ref={input}
          value={q}
          placeholder="Link to a note or to-do…"
          onChange={(e) => {
            setQ(e.target.value)
            setSel(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(total - 1, s + 1)))
            else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)))
            else if (e.key === 'Enter') (e.preventDefault(), void choose(sel))
            else if (e.key === 'Escape') (e.preventDefault(), onClose())
          }}
        />
        <ul>
          {matches.map((n, i) => (
            <li key={n.id}>
              <button className={i === sel ? 'on' : ''} onPointerEnter={() => setSel(i)} onClick={() => void choose(i)}>
                <NoteIcon note={n} size={15} /> {n.title || 'Untitled'}
              </button>
            </li>
          ))}
          {canCreate && (
            <li>
              <button className={sel === matches.length ? 'on' : ''} onPointerEnter={() => setSel(matches.length)} onClick={() => void choose(matches.length)}>
                <Plus size={15} /> Create note “{q.trim()}”
              </button>
            </li>
          )}
          {todos.map((t, n) => (
            <li key={`${t.noteId}:${t.i}`}>
              <button className={sel === todosAt + n ? 'on' : ''} onPointerEnter={() => setSel(todosAt + n)} onClick={() => void choose(todosAt + n)}>
                {t.done ? <SquareCheck size={15} aria-label="Done to-do" /> : <ListChecks size={15} aria-label="To-do" />}
                <span className="picker-todo">
                  {t.label}
                  <small>{t.title.replace(/\s+/g, ' ')}</small>
                </span>
              </button>
            </li>
          ))}
          {!total && <li className="hint">No other notes yet – type a name to create one.</li>}
        </ul>
      </div>
    </>
  )
}

/** The part of the window not covered by the on-screen keyboard. */
function visibleArea() {
  const vv = window.visualViewport
  return vv ? { top: vv.offsetTop, bottom: vv.offsetTop + vv.height } : { top: 0, bottom: window.innerHeight }
}

/** "Linked from": notes that link to this one. */
export function LinkedFrom({ noteId, onOpen }: { noteId: string; onOpen: (id: string) => void }) {
  const ws = useWorkspace()
  const from = ws.notes.filter((n) => !n.trashedAt && n.id !== noteId && n.links.includes(noteId))
  if (!from.length) return null
  return (
    <FooterList id="linked-from" title="Linked from">
      {from.map((n) => (
        <button key={n.id} onClick={() => onOpen(n.id)}>
          <NoteIcon note={n} size={14} /> <span>{(n.title || 'Untitled').replace(/\s+/g, ' ')}</span>
        </button>
      ))}
    </FooterList>
  )
}

