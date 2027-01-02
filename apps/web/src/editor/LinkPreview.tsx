import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { JSONContent } from '@tiptap/core'
import { getContent } from '@nodaro/core'
import { useNoteDoc, useWorkspace } from '../lib/workspace'
import { noteContent, render } from '../lib/printNote'
import { words, headingTarget, section } from './linkedSection'
import './linkPreview.css'

// Only text blocks. No attachment requests, interactive widgets or recursive includes.
function readable(n: JSONContent): JSONContent {
  if (n.type === 'noteLink') return { type: 'text', text: words(n) || '↗' }
  if (!n.content && !['text', 'hardBreak', 'horizontalRule', 'paragraph'].includes(n.type ?? '')) return { type: 'text', text: '' }
  if (['video', 'image', 'audio', 'drawing', 'file', 'model3d', 'flashcards', 'tracker', 'picture', 'dueDate'].includes(n.type ?? ''))
    return { type: 'text', text: '' }
  return { ...n, content: n.content?.map(readable) }
}

type Props = {
  id: string
  anchor: RefObject<HTMLButtonElement | null>
  find: string
  occurrence: number
  included: boolean
  preview: boolean
  close: () => void
  leave: () => void
  stay: () => void
  change?: (include: boolean, find: string, index: number) => void
}

export default function LinkPreview(props: Props) {
  const { notes, folders, lockedNoteIds } = useWorkspace()
  const note = notes.find((n) => n.id === props.id && !n.trashedAt)
  // Never copy even a heading from a protected folder into the host link.
  if (!note || lockedNoteIds.has(props.id) || note.sealedMeta) return null
  return <Contents {...props} title={note.title || 'Untitled'} folder={folders.find((f) => f.id === note.folderId)?.name || 'No folder'} />
}

function Contents({ id, anchor, find, occurrence, included, preview, close, leave, stay, change, title, folder }: Props & { title: string; folder: string }) {
  const panel = useRef<HTMLDivElement>(null)
  const block = useRef<HTMLSpanElement>(null)
  const [seen, setSeen] = useState(false)
  const [selection, select] = useState({ choice: find, index: occurrence })
  useEffect(() => select({ choice: find, index: occurrence }), [find, occurrence, preview])
  const { choice, index } = selection
  const [nodes, setNodes] = useState<JSONContent[]>([])
  const [html, setHtml] = useState('')
  useEffect(() => {
    if (!included || !block.current) return
    const observer = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting))
    observer.observe(block.current)
    return () => observer.disconnect()
  }, [included])
  const source = useNoteDoc(preview || (included && seen) ? id : null)
  const doc = source?.ready ? source.doc : null
  useEffect(() => {
    if (!doc) return
    const fragment = getContent(doc)
    const refresh = () => setNodes(noteContent(doc))
    refresh()
    fragment.observeDeep(refresh)
    return () => fragment.unobserveDeep(refresh)
  }, [doc])
  useEffect(() => {
    if (!included || !seen || !doc) return
    let active = true
    const part = section(nodes, find, occurrence)
    setHtml('')
    if (!part) {
      setHtml('Section not found')
      return
    }
    void render(part.map(readable), doc, 'screen')
      .then((result) => {
        if (active) setHtml(result)
      })
      .catch(() => {
        if (active) setHtml('Could not show this note.')
      })
    return () => {
      active = false
    }
  }, [doc, nodes, find, occurrence, included, seen])
  useEffect(() => {
    if (!preview) return
    const outside = (e: Event) => {
      if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) close()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', outside, true)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', outside, true)
      document.removeEventListener('keydown', key)
    }
  }, [preview, close, anchor])
  const rect = preview && anchor.current?.getBoundingClientRect()
  const part = preview ? section(nodes, choice, index) : null
  const excerpt = preview
    ? part ??
      nodes.slice(
        Math.max(
          0,
          nodes.findIndex((n) => words(n).includes(choice))
        )
      )
    : []
  const target = part ? choice : ''
  const counts = new Map<string, number>()
  const headings = (preview ? nodes : [])
    .filter((n) => n.type === 'heading' && headingTarget(n))
    .map((n) => {
      const choice = headingTarget(n)
      const key = choice.toLowerCase()
      const index = counts.get(key) ?? 0
      counts.set(key, index + 1)
      return { choice, index, label: words(n) }
    })
  const selected = headings.findIndex((h) => h.choice === target && h.index === index)
  const hide = included && choice === find && index === occurrence
  return (
    <>
      {included && (
        <span ref={block} className="included-note" inert>
          <span dangerouslySetInnerHTML={{ __html: html }} />
        </span>
      )}
      {rect &&
        createPortal(
          <div
            ref={panel}
            className="note-peek"
            role="dialog"
            aria-label="Note preview"
            onPointerEnter={stay}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') leave()
            }}
            style={{
              left: Math.max(8, Math.min(rect.left, innerWidth - 328)),
              ...(rect.bottom + 270 < innerHeight
                ? { top: rect.bottom + 4 }
                : { bottom: Math.max(8, Math.min(innerHeight - 270, innerHeight - rect.top + 4)) }),
            }}
          >
            <small>{folder}</small>
            <strong>{title}</strong>
            <p>{!doc ? 'Loading…' : excerpt.map(words).join(' ').trim().slice(0, 350) || 'No text'}</p>
            {change && (
              <>
                {!!headings.length && (
                  <select aria-label="Section" value={selected} onChange={(e) => select(headings[Number(e.target.value)] ?? { choice: '', index: 0 })}>
                    <option value={-1}>Whole note</option>
                    {headings.map((h, i) => (
                      <option key={i} value={i}>
                        {h.label}
                        {h.index ? ` (${h.index + 1})` : ''}
                      </option>
                    ))}
                  </select>
                )}
                <button onClick={() => change(!hide, hide ? find : target, target ? index : 0)}>{hide ? 'Show link only' : 'Show here'}</button>
              </>
            )}
            <button onClick={close}>Close</button>
          </div>,
          document.body
        )}
    </>
  )
}
