// What the attachment nodes share (see nodes.tsx): loading an attachment, tap(), and the Copy buttons.
import { type Editor } from '@tiptap/core'
import { useContext, useEffect, useRef, useState } from 'react'
import { Check, Copy, GripVertical, Scissors } from 'lucide-react'
import { copyBlock } from './blockClipboard'
import { fingerDrag } from './blockDrag'
import { getTranscripts } from '@nodaro/core'
import * as Y from 'yjs'
import { attachmentUrl } from '../lib/attachments'
import { NoteContext } from '../drawing/DrawingNode'

/** A Copy button's tick: shown for a moment once it has copied. */
export function useCopied(run: () => Promise<boolean>): [boolean, () => void] {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return [
    copied,
    () =>
      void run().then((ok) => {
        if (!ok) return
        setCopied(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopied(false), 1500)
      }),
  ]
}

/** Copy / Cut for a picture, recording or file: to paste it in another note. */
export function BlockCopyButtons({ editor, getPos, doc, what }: { editor: Editor; getPos: () => number | undefined; doc: Y.Doc; what: string }) {
  const [copied, copy] = useCopied(() => copyBlock(editor, getPos(), doc))
  return (
    <>
      <button className="block-copy" {...tap(copy)} title={`Copy this ${what} (paste it in any note)`} aria-label={copied ? 'Copied' : `Copy ${what}`}>
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </button>
      <button className="block-copy" {...tap(() => void copyBlock(editor, getPos(), doc, true))} title={`Cut this ${what} – to move it to another note`} aria-label={`Cut ${what}`}>
        <Scissors size={15} />
      </button>
    </>
  )
}

// --- Audio ------------------------------------------------------------------

/** Copy text, with a fallback for browsers without the async clipboard. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
}

export function useAttachmentUrl(id: string | null) {
  const [url, setUrl] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (!id) return
    let alive = true
    let retry: ReturnType<typeof setTimeout>
    const load = async () => {
      const u = await attachmentUrl(id)
      if (!alive) return
      if (u) setUrl(u)
      else {
        setMissing(true)
        retry = setTimeout(load, 15_000) // not downloaded yet / offline
      }
    }
    void load()
    return () => {
      alive = false
      clearTimeout(retry)
    }
  }, [id])
  return { url, missing }
}

/** Text the server extracted from an attachment (OCR / transcript), synced in the note. */
export function useAttachmentText(id: string, key = `att:${id}`) {
  const ctx = useContext(NoteContext)
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!ctx) return
    const tr = getTranscripts(ctx.doc)
    const update = () => setText(tr.get(key) ?? null)
    update()
    tr.observe(update)
    return () => tr.unobserve(update)
  }, [ctx, id, key])
  return text
}

/**
 * Button handlers that work for finger and Pencil on iPad as well as the
 * mouse: touch/pen act on pointerup (inside a note, iOS doesn't always
 * deliver the click), the mouse on click.
 */
// when a touch last acted (kept outside: a button whose action re-renders gets new handlers,
// and the click that follows the touch mustn't act a second time – a menu would open and shut)
let touchActedAt = 0
export function tap(action: () => void) {
  return {
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    onPointerUp: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') return
      const r = e.currentTarget.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return
      e.preventDefault()
      touchActedAt = Date.now()
      action()
    },
    // the touch acted on pointerup: cancel what iOS does after it (the late mouse events, and
    // putting the caret in the note). If the action moved things, they would land on the note
    // under the finger and open the keyboard – e.g. a flash card shrinking as it turns back.
    onTouchEnd: (e: React.TouchEvent) => {
      if (Date.now() - touchActedAt < 800 && e.cancelable) e.preventDefault()
    },
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation()
      if (Date.now() - touchActedAt < 800) return // already handled on pointerup
      action()
    },
  }
}

// --- Dragging a block ---------------------------------------------------------

/**
 * Where a draggable block (tracker, flash cards) can be dragged from. ProseMirror makes the
 * whole block `draggable`, and then a press-and-drag inside one of its text boxes moves the
 * block instead of selecting the text (on iPhone and iPad a long press lifts the block).
 * Put the returned ref on the NodeViewWrapper: the block is draggable only when the press
 * starts on a `[data-drag-handle]` (a grip, or the wrapper itself), and never from a text box
 * or from inside a `.no-drag` part that has no grip of its own.
 * `finger`: fingers and pencils move it too, in our own way (fingerDrag), not the browser's.
 */
export function useDragFromHandle<T extends HTMLElement>(finger?: { editor: Editor; getPos: () => number | undefined }) {
  const ref = useRef<T>(null)
  useEffect(() => {
    // the node's own element, the one ProseMirror set draggable on
    const outer = ref.current?.parentElement
    if (!outer) return
    outer.draggable = false
    const stopFinger = finger && fingerDrag(ref.current!, finger.editor, finger.getPos)
    const down = (e: PointerEvent) => {
      if (finger && e.pointerType !== 'mouse') return void (outer.draggable = false)
      const t = e.target instanceof Element ? e.target : null
      outer.draggable = Boolean(t?.closest('[data-drag-handle], .no-drag, input, textarea, select, [contenteditable="true"]')?.hasAttribute('data-drag-handle'))
    }
    outer.addEventListener('pointerdown', down, true)
    return () => {
      stopFinger?.()
      outer.removeEventListener('pointerdown', down, true)
      outer.draggable = true
    }
  }, [])
  return ref
}

/** The grip to drag a block by (see useDragFromHandle). */
export function DragGrip({ what }: { what: string }) {
  return (
    <span className="block-grip" data-drag-handle="" title={`Drag to move this ${what}`} aria-hidden>
      <GripVertical size={16} />
    </span>
  )
}
