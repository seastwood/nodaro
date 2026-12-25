import { useEffect, useRef, useState } from 'react'
import type * as Y from 'yjs'
import { ArrowDown, ArrowUp, CopyPlus, Eye, EyeOff, Lock, LockOpen, Merge, Pencil, Plus, Trash2 } from 'lucide-react'
import { addLayer, deleteLayer, duplicateLayer, mergeDown, mergeTarget, moveLayer, setStill, updateLayer, type Layer } from '@nodaro/core'

/** The canvas's layers, the top one first. Tap one to draw on it. */
export function CanvasLayers({
  doc,
  drawingId,
  layers,
  active,
  frame,
  animated,
  change,
  onPick,
  onOpacity,
}: {
  doc: Y.Doc
  drawingId: string
  /** bottom first */
  layers: Layer[]
  active: Layer
  /** the frame on screen */
  frame: string
  /** it has more than one */
  animated: boolean
  /** makes a change that can be undone by itself */
  change: (run: () => void) => void
  onPick: (id: string) => void
  /** while the slider moves: shown, not saved yet (null: done) */
  onOpacity: (opacity: number | null) => void
}) {
  const [naming, setNaming] = useState<string | null>(null)
  const [opacity, setOpacity] = useState<number | null>(null)
  const opacityNow = useRef<number | null>(null)
  const set = (id: string, patch: Partial<Layer>) => change(() => updateLayer(doc, drawingId, id, patch))
  const at = layers.indexOf(active)
  const slide = (v: number | null) => {
    opacityNow.current = v
    setOpacity(v)
    onOpacity(v)
  }
  const slid = () => {
    const v = opacityNow.current
    if (v === null) return
    if (v !== active.opacity) set(active.id, { opacity: v })
    slide(null)
  }
  // another layer was picked before the slider was let go
  useEffect(() => slide(null), [active.id]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="canvas-layers" role="group" aria-label="Layers">
      <div className="canvas-layers-head">
        <strong>Layers</strong>
        <button onClick={() => change(() => onPick(addLayer(doc, drawingId, active.id)))} title="New layer above this one">
          <Plus size={16} /> Add
        </button>
      </div>
      <ul>
        {[...layers].reverse().map((l) => (
          <li key={l.id} className={`${l.id === active.id ? 'on' : ''}${l.hidden ? ' off' : ''}`}>
            <button className="icon" onClick={() => set(l.id, { hidden: !l.hidden })} aria-label={`${l.hidden ? 'Show' : 'Hide'} ${l.name}`} title={l.hidden ? 'Show' : 'Hide'}>
              {l.hidden ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
            {naming === l.id ? (
              <input
                autoFocus
                defaultValue={l.name}
                maxLength={60}
                aria-label="Layer name"
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => {
                  const name = e.currentTarget.value.trim()
                  setNaming(null)
                  if (name && name !== l.name) set(l.id, { name })
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') e.currentTarget.value = l.name
                  if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
                }}
              />
            ) : (
              <button className="name" aria-pressed={l.id === active.id} onClick={() => onPick(l.id)} onDoubleClick={() => setNaming(l.id)}>
                {l.name}
              </button>
            )}
            <button className="icon" onClick={() => set(l.id, { locked: !l.locked })} aria-label={`${l.locked ? 'Unlock' : 'Lock'} ${l.name}`} title={l.locked ? 'Unlock' : 'Lock: nothing changes on it'}>
              {l.locked ? <Lock size={16} /> : <LockOpen size={16} className="faint" />}
            </button>
          </li>
        ))}
      </ul>
      <label className="canvas-opacity">
        Opacity
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round((opacity ?? active.opacity) * 100)}
          onChange={(e) => slide(Number(e.target.value) / 100)}
          onPointerUp={slid}
          onPointerCancel={slid}
          onKeyUp={slid}
          onBlur={slid}
        />
        <span>{Math.round((opacity ?? active.opacity) * 100)}%</span>
      </label>
      {(animated || active.still) && (
        <label className="canvas-still" title="A background: drawn once, there in all the frames">
          <input type="checkbox" checked={Boolean(active.still)} disabled={active.locked} onChange={(e) => change(() => setStill(doc, drawingId, active.id, e.target.checked, frame))} />
          Same in every frame
        </label>
      )}
      <div className="canvas-layer-actions">
        <button className="icon" onClick={() => change(() => moveLayer(doc, drawingId, active.id, 1))} disabled={at === layers.length - 1} aria-label="Move layer up" title="Move up">
          <ArrowUp size={17} />
        </button>
        <button className="icon" onClick={() => change(() => moveLayer(doc, drawingId, active.id, -1))} disabled={at === 0} aria-label="Move layer down" title="Move down">
          <ArrowDown size={17} />
        </button>
        <button className="icon" onClick={() => setNaming(active.id)} aria-label="Rename layer" title="Rename">
          <Pencil size={16} />
        </button>
        <button
          className="icon"
          onClick={() =>
            change(() => {
              const id = duplicateLayer(doc, drawingId, active.id)
              if (id) onPick(id)
            })
          }
          aria-label="Duplicate layer"
          title="Duplicate"
        >
          <CopyPlus size={17} />
        </button>
        <button
          className="icon"
          disabled={!mergeTarget(layers, active.id)}
          onClick={() =>
            change(() => {
              const id = mergeDown(doc, drawingId, active.id)
              if (id) onPick(id)
            })
          }
          aria-label="Merge with the layer below"
          title="Merge with the layer below (both shown, unlocked, equally opaque, and both the same in every frame or neither)"
        >
          <Merge size={17} />
        </button>
        <button
          className="icon danger"
          disabled={layers.length < 2 || active.locked}
          onClick={() => {
            const next = layers[at - 1] ?? layers[at + 1]
            change(() => deleteLayer(doc, drawingId, active.id))
            onPick(next.id)
          }}
          aria-label="Delete layer"
          title="Delete"
        >
          <Trash2 size={17} />
        </button>
      </div>
    </div>
  )
}
