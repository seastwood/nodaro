// A picture in a note: its buttons, resizing, ink drawn over it and the words found in it (see nodes.tsx).
import { errorText } from '../lib/jobs'
import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { useContext, useEffect, useRef, useState } from 'react'
import { Loader2, PenLine, RotateCw, ScanText } from 'lucide-react'
import { primePictureCopy } from './blockClipboard'
import { convertImage } from '../lib/ai'
import { getTranscripts, newId, wordsKey } from '@nodaro/core'
import { TextSelection } from '@tiptap/pm/state'
import { addAttachment, attachmentBlob } from '../lib/attachments'
import { rotateImage } from '../lib/rotate'
import { NoteContext } from '../drawing/DrawingNode'
import { DrawingCanvas } from '../drawing/LazyDrawingCanvas'
import { inkUi, useInkUi } from '../drawing/toolState'
import { useUndoManager } from './undo'
import { keepKeyboardDown } from '../lib/keyboard'
import { openImageViewer } from '../lib/imageViewer'
import { useFindInNode, useInkMatches, usePictureMatches, useTranscript, WordHighlights } from './findHighlights'
import { recognizeImageWords, useDeviceOcr } from '../lib/deviceOcr'
import { BlockCopyButtons, useAttachmentUrl, tap } from './nodeCommon'

// --- Image ------------------------------------------------------------------

/** Pictures located by attachment id this session, so each is read at most once. */
const wordBoxesTried = new Set<string>()

/**
 * iOS app: work out where each word of a picture is (Apple Vision), the first
 * time a search matches its text. Kept with the note, so every device can
 * then highlight the words.
 */
function usePictureWordBoxes(doc: import('yjs').Doc | undefined, attachmentId: string, wanted: boolean) {
  useEffect(() => {
    if (!doc || !wanted || !useDeviceOcr() || wordBoxesTried.has(attachmentId)) return
    wordBoxesTried.add(attachmentId)
    void (async () => {
      try {
        const blob = await attachmentBlob(attachmentId)
        if (!blob) return wordBoxesTried.delete(attachmentId) // not downloaded yet: try again later
        const words = await recognizeImageWords(blob)
        getTranscripts(doc).set(wordsKey(attachmentId), JSON.stringify(words))
      } catch {
        /* best effort: the whole picture is still marked */
      }
    })()
  }, [doc, attachmentId, wanted])
}

function ImageView({ node, selected, updateAttributes, editor, getPos }: ReactNodeViewProps) {
  const { url, missing } = useAttachmentUrl(node.attrs.attachmentId)
  const ctx = useContext(NoteContext)
  const um = useUndoManager()
  const drawingId = node.attrs.drawingId as string | null
  const markingUp = useInkUi((s) => drawingId !== null && s.activeDrawing === drawingId)
  const [aspect, setAspect] = useState<number | null>(null)
  /** the file isn't a picture this device can show */
  const [broken, setBroken] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Find in note: highlight matching words in the picture and in handwriting drawn on it
  const find = useFindInNode(editor, getPos)
  const inkMatches = useInkMatches(ctx?.doc, drawingId, find.query)
  const picture = usePictureMatches(ctx?.doc, node.attrs.attachmentId, find.query)
  const pictureText = useTranscript(ctx?.doc, `att:${node.attrs.attachmentId}`)
  usePictureWordBoxes(ctx?.doc, node.attrs.attachmentId, Boolean(find.query && !picture.located && pictureText?.toLocaleLowerCase().includes(find.query.trim().toLocaleLowerCase())))
  const convert = async () => {
    setBusy(true)
    setError(null)
    try {
      await convertImage(editor, ctx?.noteId ?? '', node.attrs.attachmentId, () => {
        const pos = getPos()
        return typeof pos === 'number' ? pos + node.nodeSize : undefined
      })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  /** The picture turned a quarter clockwise (a photo taken on its side): a turned copy takes its place. */
  const rotate = async () => {
    setBusy(true)
    setError(null)
    try {
      const blob = await attachmentBlob(node.attrs.attachmentId)
      if (!blob) throw new Error('The picture hasn’t downloaded yet – try again in a moment.')
      const turned = await rotateImage(blob, 1)
      const id = await addAttachment(turned, `${((node.attrs.alt as string) || 'picture').slice(0, 60)}.${turned.type === 'image/png' ? 'png' : 'jpg'}`)
      updateAttributes({ attachmentId: id })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  /** Open the picture's ink layer (created on first use) to draw on it. */
  const markUp = () => {
    let id = drawingId
    if (!id) {
      id = newId()
      updateAttributes({ drawingId: id })
    }
    inkUi.set({ activeDrawing: id, palette: null })
  }
  // The Pencil touching a picture starts marking it up (that first touch
  // only opens it, like a closed drawing); mouse and fingers keep selecting,
  // resizing and scrolling.
  const onPenDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'pen' || !editor.isEditable || markingUp) return
    if ((e.target as HTMLElement).closest('button, .image-resize')) return
    e.preventDefault()
    e.stopPropagation()
    markUp()
  }

  // A tap on the picture (finger or mouse) selects it – its corner handle
  // resizes it – and a tap on the selected picture opens it full screen. The
  // Pencil marks it up instead. (Read-only: a tap opens it.)
  const tapStart = useRef<{ x: number; y: number; t: number; selected: boolean } | null>(null)
  const openViewer = () => {
    if (!url || !ctx) return
    openImageViewer({
      attachmentId: node.attrs.attachmentId,
      url,
      alt: (node.attrs.alt as string) || 'Picture',
      doc: ctx.doc,
      undoManager: um,
      drawingId,
      ensureDrawing: () => {
        const id = newId()
        updateAttributes({ drawingId: id })
        return id
      },
      editable: editor.isEditable,
    })
  }
  const onImgPointerDown = (e: React.PointerEvent) => {
    tapStart.current = e.pointerType === 'pen' || markingUp ? null : { x: e.clientX, y: e.clientY, t: Date.now(), selected }
  }
  const onImgPointerUp = (e: React.PointerEvent) => {
    const s = tapStart.current
    tapStart.current = null
    if (!s || Date.now() - s.t >= 500 || Math.hypot(e.clientX - s.x, e.clientY - s.y) >= 8) return
    if (s.selected || !editor.isEditable) return openViewer()
    const pos = getPos()
    if (typeof pos === 'number') editor.chain().setNodeSelection(pos).run()
  }

  // selected, a click anywhere else (or Escape) lets it go – even outside the note's text, where
  // the editor itself wouldn't move the selection (the margins, another panel)
  const wrapRef = useRef<HTMLDivElement>(null)
  // while it's marked up, it's a drawing: tapping it leaves the keyboard down
  useEffect(() => {
    const el = wrapRef.current
    return el ? keepKeyboardDown(el, () => el.classList.contains('marking-up')) : undefined
  }, [])
  useEffect(() => {
    if (!selected || markingUp) return
    const release = () => {
      const pos = getPos()
      if (typeof pos !== 'number' || !(editor.state.selection as { node?: unknown }).node) return
      const after = Math.min(pos + node.nodeSize, editor.state.doc.content.size)
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(after))))
    }
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null
      // its own buttons and handle, its viewer, menus and dialogs opened from it
      if (!t || wrapRef.current?.contains(t) || t.closest('.image-viewer, .menu, .dialog, .dialog-backdrop')) return
      // in the note's text the editor moves the selection by itself
      if (editor.view.dom.contains(t) && t.closest('.ProseMirror > *')) return
      release()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && release()
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('keydown', key)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, markingUp])

  // selected: its file made ready, so ⌘C copies the picture itself
  useEffect(() => {
    if (selected && node.attrs.attachmentId) primePictureCopy(node.attrs.attachmentId as string)
  }, [selected, node.attrs.attachmentId])

  const width = node.attrs.width as number | null
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // The frame hugs the image, so the handle always sits on its corner.
    const frame = e.currentTarget.closest('.image-frame') as HTMLElement
    // a picture given a size sits beside the next one when both fit: its node's box is that size
    const box = (frame.closest('.node-image') as HTMLElement | null) ?? frame
    const startX = e.clientX
    const startW = frame.getBoundingClientRect().width
    // the text column's width
    const col = box.parentElement as HTMLElement
    const pad = parseFloat(getComputedStyle(col).paddingLeft) + parseFloat(getComputedStyle(col).paddingRight)
    const parentW = col.clientWidth - (box === frame ? 0 : pad)
    const move = (ev: PointerEvent) => {
      const w = `${Math.max(60, Math.min(parentW, startW + ev.clientX - startX))}px`
      if (box === frame) frame.style.width = w
      else (box.style.width = w), (frame.style.width = '100%')
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const w = Math.max(60, Math.min(parentW, startW + ev.clientX - startX))
      updateAttributes({ width: Math.round((w / parentW) * 100) })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <NodeViewWrapper ref={wrapRef} className={`image-block${selected ? ' selected' : ''}${markingUp ? ' marking-up' : ''}`} data-drag-handle="">
      {url && broken ? (
        <div className="attachment-placeholder">This picture can’t be shown{node.attrs.alt ? `: ${node.attrs.alt}` : ''}</div>
      ) : url ? (
        <div className="image-frame" style={width ? { width: '100%' } : undefined} onPointerDownCapture={onPenDown}>
          <img
            src={url}
            alt={node.attrs.alt ?? ''}
            draggable={false}
            onPointerDown={onImgPointerDown}
            onPointerUp={onImgPointerUp}
            onError={() => setBroken(true)}
            onLoad={(e) => {
              const img = e.currentTarget
              if (img.naturalWidth) setAspect(img.naturalHeight / img.naturalWidth)
            }}
          />
          <WordHighlights rects={picture.rects} current={find.current} />
          {ctx && drawingId && aspect && (
            <DrawingCanvas
              doc={ctx.doc}
              drawingId={drawingId}
              undoManager={um}
              editable={editor.isEditable}
              overlay={{ aspect }}
              highlights={{ rects: inkMatches, current: find.current }}
            />
          )}
          {/* its buttons, once it's tapped (selected): over its top edge, so
              nothing moves when they appear */}
          {selected && editor.isEditable && !markingUp && (
            <div className="image-actions">
              <button {...tap(markUp)} title="Draw on this picture (or just touch it with Apple Pencil)">
                <PenLine size={15} /> Mark up
              </button>
              <button
                {...tap(() => void rotate())}
                disabled={busy || Boolean(drawingId)}
                title={drawingId ? 'A picture you’ve drawn on can’t be turned – the drawing wouldn’t line up' : 'Turn it a quarter clockwise'}
                aria-label="Rotate picture"
              >
                <RotateCw size={15} />
              </button>
              <button {...tap(() => void convert())} disabled={busy} title="Read the handwriting or text in this picture and add it below">
                {busy ? <Loader2 size={15} className="spin" /> : <ScanText size={15} />} {busy ? 'Reading…' : 'Convert to text'}
              </button>
              {ctx && <BlockCopyButtons editor={editor} getPos={getPos} doc={ctx.doc} what="picture" />}
            </div>
          )}
          {selected && editor.isEditable && !markingUp && (
            <div className="image-resize" onPointerDown={startResize} title="Drag to resize" aria-label="Resize image" />
          )}
        </div>
      ) : (
        <div className="attachment-placeholder">
          {missing ? 'Image will appear when synced' : <Loader2 className="spin" size={18} />}
        </div>
      )}
      {error && (
        <div className="drawing-error" role="alert">
          {error}{' '}
          <button className="link" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}
    </NodeViewWrapper>
  )
}

export const ImageNode = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    // drawingId: ink drawn on top of the picture (created when first marked up)
    return { attachmentId: { default: null }, alt: { default: '' }, width: { default: null }, drawingId: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'img[data-attachment-id]', getAttrs: (el) => ({ attachmentId: (el as HTMLElement).dataset.attachmentId }) }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes({ 'data-attachment-id': HTMLAttributes.attachmentId, alt: HTMLAttributes.alt })]
  },
  addNodeView() {
    // Touches on the picture's own controls are theirs alone: the editor
    // mustn't turn them into selecting the picture (which can swallow the tap).
    return ReactNodeViewRenderer(ImageView, {
      // sized: as wide as that, beside the pictures next to it when they fit (see .node-image[data-sized])
      attrs: ({ node }): Record<string, string> => (node.attrs.width ? { 'data-sized': '', style: `width: ${node.attrs.width}%` } : { style: '' }),
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('.image-actions, .image-resize, .drawing-canvas.overlay.open, .drawing-canvas.overlay.replay')),
    })
  },
})
