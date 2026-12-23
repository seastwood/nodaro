import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Palette, Redo2, Undo2 } from 'lucide-react'
import { ColorRow, ShapeRow, SizeRow, ToolButtons } from './InkToolbar'
import { inkUi, useInkUi, useTools } from './toolState'
import { useUndoManager, useUndoState } from '../editor/undo'
import { hideKeyboardIfTyping, useKeyboardOpen } from '../lib/keyboard'
import { useSettings } from '../lib/settings'

/**
 * Apple Pencil side-button support.
 *
 * The iOS app forwards UIPencilInteraction events as a DOM event:
 *   window.dispatchEvent(new CustomEvent('nodaro:pencil', { detail }))
 * where detail = { kind: 'tap' | 'squeeze', action, x?, y? } and `action` is
 * the user's system preference (Settings › Apple Pencil):
 *   switchEraser | switchPrevious | showColorPalette | showInkAttributes | ignore
 *
 * Double-tap follows the system preference; squeeze (Pencil Pro) opens this
 * palette next to the pencil with undo/redo, tools, colours and sizes — the
 * same thing Apple Notes does.
 *
 * In a browser none of this arrives: Safari doesn't tell web pages about the
 * side button (iPadOS shows its own undo/redo for it). PencilToolsButton
 * stands in for it there.
 */
export function PencilPalette() {
  const palette = useInkUi((s) => s.palette)
  const um = useUndoManager()
  const { canUndo, canRedo } = useUndoState(um)
  const shapeTool = useTools((s) => s.tool === 'shape')
  if (!palette) return null
  const close = () => inkUi.set({ palette: null })
  const w = 340
  const left = Math.min(Math.max(8, palette.x - w / 2), innerWidth - w - 8)
  const top = palette.y > innerHeight - 260 ? palette.y - 240 : palette.y + 24
  return (
    <>
      {/* Closed when the tap is over, not as it starts: with the backdrop gone
          already, the rest of the tap would land on the text below, put the
          cursor there and open the keyboard. */}
      <div
        className="palette-backdrop"
        onMouseDown={(e) => e.preventDefault()}
        onTouchEnd={(e) => {
          e.preventDefault()
          close()
        }}
        onTouchCancel={close}
        onClick={close}
      />
      <div className="pencil-palette" style={{ left, top, width: w }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="palette-row">
          <button onClick={() => um?.undo()} disabled={!canUndo} aria-label="Undo">
            <Undo2 size={22} />
          </button>
          <button onClick={() => um?.redo()} disabled={!canRedo} aria-label="Redo">
            <Redo2 size={22} />
          </button>
        </div>
        <ToolButtons compact />
        {shapeTool && <ShapeRow />}
        <ColorRow />
        <SizeRow />
      </div>
    </>
  )
}

/**
 * The web version's stand-in for the Pencil's side button: a round button in
 * the corner that opens the same palette and puts the keyboard away. It also
 * stays while the keyboard is up after a stray touch on the text closed the
 * drawing, and then goes back to that drawing.
 */
export function PencilToolsButton({ drawingHere, hasDrawing }: { drawingHere: boolean; hasDrawing: (id: string) => boolean }) {
  const active = useInkUi((s) => s.activeDrawing)
  const pencilSeen = useInkUi((s) => s.pencilSeen)
  const alwaysShow = useSettings((s) => s.inkToolbar === 'always')
  const typing = useKeyboardOpen()
  const [last, setLast] = useState<string | null>(null)
  useEffect(() => {
    if (drawingHere) setLast(active)
  }, [active, drawingHere])

  if (Capacitor.isNativePlatform() || !pencilSeen || alwaysShow) return null
  const goBackTo = active === null && typing && last && hasDrawing(last) ? last : null
  if (!drawingHere && !goBackTo) return null
  return (
    <button
      className="pencil-tools-button"
      // don't take focus first: that would close the keyboard, and move this button, before the tap is over
      onPointerDown={(e) => e.preventDefault()}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        hideKeyboardIfTyping()
        inkUi.set({ activeDrawing: goBackTo ?? active, palette: { x: r.left + r.width / 2, y: r.top } })
      }}
      title="Pens, colours and sizes (also closes the keyboard)"
      aria-label="Drawing tools"
    >
      <Palette size={22} />
    </button>
  )
}
