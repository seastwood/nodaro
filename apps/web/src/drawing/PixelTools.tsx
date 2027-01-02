import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { RootClass } from '../lib/rootClass'
import { BoxSelect, ClipboardPaste, Copy, CopyPlus, Eraser, Grid3x3, PaintBucket, Pencil, Pipette, Redo2, Scissors, Trash2, Undo2 } from 'lucide-react'
import { MAX_GRID, cleanGrid, type Grid } from '@nodaro/core'
import { Popover } from '../components/Popover'
import { useUndoManager, useUndoState } from '../editor/undo'
import { ColorPicker, PIXEL_PALETTE } from './ColorPicker'
import { useInkClipboard } from './inkClipboard'
import { CloseBar, OpenBar } from './InkToolbar'
import { pixelState, selectPixelTool, setPixelColor, usePixels, type PixelTool } from './pixelState'
import { inkUi, useInkUi, useTools } from './toolState'

const TOOLS: { tool: PixelTool; label: string; key: string; icon: typeof Pencil }[] = [
  { tool: 'pencil', label: 'Pencil', key: 'b', icon: Pencil },
  { tool: 'eraser', label: 'Eraser', key: 'e', icon: Eraser },
  { tool: 'fill', label: 'Fill', key: 'g', icon: PaintBucket },
  { tool: 'pick', label: 'Pick a colour from the sprite', key: 'i', icon: Pipette },
  { tool: 'select', label: 'Select a part, to move or copy it', key: 'm', icon: BoxSelect },
]
/** The tool a key stands for, as in other pixel editors. */
export const toolForKey = (key: string) => TOOLS.find((t) => t.key === key)?.tool ?? null

/** What see-through looks like: a chequerboard, its squares a whole number of pixels. */
export function checkered({ w, h }: Grid): CSSProperties {
  const n = Math.max(1, Math.round(Math.max(w, h) / 16)) * 2
  return { backgroundColor: '#ffffff', backgroundImage: 'conic-gradient(#e6e6ea 25%, #ffffff 0 50%, #e6e6ea 0 75%, #ffffff 0)', backgroundSize: `${(n / w) * 100}% ${(n / h) * 100}%` }
}

/**
 * The bar at the bottom while a sprite is drawn. With something selected, a colour is given to that.
 * Put away as the canvas's is (InkToolbar), the Pencil's squeeze brings up its tools with the colours.
 */
export function PixelToolbar({ selected, used, onAction }: { /** pixels selected */ selected: number; /** the colours in the sprite */ used: () => string[]; onAction: (action: string, color?: string) => void }) {
  const um = useUndoManager()
  const { canUndo, canRedo } = useUndoState(um)
  const { tool, color, brush, lines } = usePixels((s) => s)
  const clip = useInkClipboard()
  const closed = useTools((s) => !!s.canvasBarClosed)
  const [colors, setColors] = useState<string[] | null>(null)
  const colorRef = useRef<HTMLButtonElement>(null)
  const usedNow = useRef(used)
  usedNow.current = used
  // the Pencil's squeeze: the colours
  const palette = useInkUi((s) => s.palette)
  useEffect(() => {
    if (!palette) return
    inkUi.set({ palette: null })
    setColors((c) => (c ? null : usedNow.current()))
  }, [palette])
  const pick = (c: string) => {
    if (selected) onAction('recolor-selection', c)
    setPixelColor(c)
  }
  const undoRedo = (
    <>
      <button data-keep-open onClick={() => um?.undo()} disabled={!canUndo} aria-label="Undo" title="Undo">
        <Undo2 size={20} />
      </button>
      <button data-keep-open onClick={() => um?.redo()} disabled={!canRedo} aria-label="Redo" title="Redo">
        <Redo2 size={20} />
      </button>
    </>
  )
  const tools = (
    <div className="ink-tools">
      {TOOLS.map(({ tool: t, label, key, icon: Icon }) => (
        <button key={t} className={`ink-tool${tool === t ? ' on' : ''}`} title={`${label} (${key.toUpperCase()})`} aria-label={label} aria-pressed={tool === t} onClick={() => selectPixelTool(t)}>
          <Icon size={20} />
        </button>
      ))}
    </div>
  )
  const sizes = (
    <div className="ink-sizes">
      {[1, 2, 3, 4].map((n) => (
        <button key={n} data-keep-open className={`size${brush === n ? ' on' : ''}`} onClick={() => pixelState.set({ brush: n })} aria-label={`Brush of ${n} px`} title={`${n} × ${n} px`}>
          <span style={{ width: n * 4, height: n * 4, borderRadius: 0 }} />
        </button>
      ))}
    </div>
  )
  const picker = colors && (
    <Popover anchorRef={colorRef} className="canvas-menu" onClose={() => setColors(null)}>
      {closed && (
        <div className="pixel-squeezed">
          {tools}
          <div>
            {undoRedo}
            {sizes}
          </div>
        </div>
      )}
      <ColorPicker value={color} used={colors} usedLabel="In this sprite" onPick={pick} />
    </Popover>
  )
  if (closed && selected === 0)
    return (
      <>
        <OpenBar ref={colorRef} icon={TOOLS.find((t) => t.tool === tool)!.icon} color={tool === 'pencil' || tool === 'fill' ? color : undefined} onPaste={tool === 'select' && clip > 0 ? () => onAction('paste') : undefined} />
        {picker}
      </>
    )
  return (
    <div className="ink-toolbar pixel-toolbar" role="toolbar" aria-label="Pixel tools" onPointerDown={(e) => e.preventDefault()}>
      <RootClass name="has-ink-toolbar" />
      {undoRedo}
      <span className="sep" />
      {tools}
      <span className="sep" />
      <button ref={colorRef} className="pixel-color" onClick={() => setColors(colors ? null : used())} aria-label="Colours" title="Colours">
        <span style={{ background: color }} />
      </button>
      {selected > 0 ? (
        <>
          <span className="sel-label">{selected} px selected</span>
          <button onClick={() => onAction('copy-selection')} aria-label="Copy selection" title="Copy (⌘C) – paste it in this or another sprite">
            <Copy size={19} />
          </button>
          <button onClick={() => onAction('cut-selection')} aria-label="Cut selection" title="Cut (⌘X)">
            <Scissors size={19} />
          </button>
          <button onClick={() => onAction('duplicate-selection')} aria-label="Duplicate selection" title="Duplicate (⌘D)">
            <CopyPlus size={19} />
          </button>
          <button onClick={() => onAction('delete-selection')} aria-label="Delete selection" className="danger">
            <Trash2 size={20} />
          </button>
        </>
      ) : (
        <>
          {tool === 'select' && clip > 0 && (
            <button onClick={() => onAction('paste')} aria-label="Paste pixels" title="Paste (⌘V)">
              <ClipboardPaste size={19} />
            </button>
          )}
          <div className="ink-colors">
            {PIXEL_PALETTE.map((c) => (
              <button key={c} className={`swatch${c === color ? ' on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => pick(c)} />
            ))}
          </div>
          {sizes}
        </>
      )}
      <button className={lines ? 'on' : ''} onClick={() => pixelState.set({ lines: !lines })} aria-label="Lines between the pixels" aria-pressed={lines} title="Lines between the pixels">
        <Grid3x3 size={19} />
      </button>
      {selected === 0 && <CloseBar onClose={() => setColors(null)} />}
      {picker}
    </div>
  )
}

const SIDES = [8, 16, 24, 32, 48, 64, 128]
/** A sprite's size: square ones to pick, or any other. */
export function GridSizes({ grid, onPick }: { grid: Grid; onPick: (grid: Grid) => void }) {
  const [w, setW] = useState(String(grid.w))
  const [h, setH] = useState(String(grid.h))
  const typed = cleanGrid({ w, h })
  const side = (label: string, value: string, set: (v: string) => void) => <input type="number" inputMode="numeric" min={1} max={MAX_GRID} value={value} aria-label={label} onChange={(e) => set(e.target.value)} />
  return (
    <>
      <div className="menu-label">Size, in pixels</div>
      <div className="grid-sizes">
        {SIDES.map((n) => (
          <button key={n} className={grid.w === n && grid.h === n ? 'on' : ''} onClick={() => onPick({ w: n, h: n })} aria-label={`${n} × ${n}`}>
            {n}
          </button>
        ))}
      </div>
      <form
        className="grid-size"
        onSubmit={(e) => {
          e.preventDefault()
          if (typed) onPick(typed)
        }}
      >
        {side('Pixels across', w, setW)} × {side('Pixels down', h, setH)}
        <button type="submit" data-keep-open disabled={!typed}>
          Set
        </button>
      </form>
    </>
  )
}
