import { useEffect, useRef, useState } from 'react'
import type * as Y from 'yjs'
import { X } from 'lucide-react'
import { frameTicks, canvasHeight, getFps, getGrid, listFrames } from '@nodaro/core'
import { saveBlob } from '../lib/files'
import { showToast } from '../lib/toast'
import { Stopped, gifSize, makeGif, makeSheet, makeVideo, noVideo, sheetLayout, spriteWidths, videoSize } from './canvasExport'

type Kind = 'video' | 'gif' | 'sheet'
/** widths, in pixels: of the picture, or of one frame on a sheet */
const WIDTHS: Record<Kind, number[]> = { video: [640, 1280, 1920], gif: [240, 480, 800], sheet: [32, 64, 128, 256, 512] }

/** Saves an animation as a video, a GIF or a sprite sheet: to the device, or into the note. */
export function CanvasExport({ doc, drawingId, name, onInsert, onClose }: { doc: Y.Doc; drawingId: string; name: string; /** null: the note can't be changed */ onInsert: ((file: File) => Promise<boolean>) | null; onClose: () => void }) {
  const wontVideo = noVideo()
  const [kind, setKind] = useState<Kind>(wontVideo ? 'gif' : 'video')
  const [grid] = useState(() => getGrid(doc, drawingId))
  const choices: Record<Kind, number[]> = grid ? { video: spriteWidths(grid, true), gif: spriteWidths(grid, false), sheet: spriteWidths(grid, false) } : WIDTHS
  const [widths, setWidths] = useState<Record<Kind, number>>(() =>
    // (a sprite sheet is for a game: at its real size)
    grid ? { video: choices.video[1] ?? choices.video[0], gif: Math.max(grid.w, ...choices.gif.filter((w) => w <= 512)), sheet: grid.w } : { video: 1280, gif: 480, sheet: 128 },
  )
  const [times, setTimes] = useState(1)
  const [clear, setClear] = useState<Record<Kind, boolean>>({ video: false, gif: Boolean(grid), sheet: true })
  const [oneRow, setOneRow] = useState(false)
  const [done, setDone] = useState<number | null>(null)
  /** it's made, and being put where it goes: too late to stop */
  const [made, setMade] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const work = useRef<AbortController | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    root.current?.focus()
    return () => work.current?.abort()
  }, [])

  const frames = listFrames(doc, drawingId)
  const width = widths[kind]
  const seconds = (frameTicks(frames) / getFps(doc, drawingId)) * (kind === 'video' ? times : 1)
  const cell = gifSize(doc, drawingId, width)
  const sheet = kind === 'sheet' ? sheetLayout(frames.length, cell, oneRow) : null
  const tooBig = kind === 'sheet' && !sheet
  const size = kind === 'video' ? videoSize(canvasHeight(doc, drawingId), width) : cell
  const busy = done !== null

  const make = async (to: 'device' | 'note') => {
    const control = (work.current = new AbortController())
    setError(null)
    setDone(0)
    setMade(false)
    try {
      const blob =
        kind === 'video'
          ? await makeVideo(doc, drawingId, { width, times }, setDone, control.signal)
          : kind === 'gif'
            ? await makeGif(doc, drawingId, { width, clear: clear.gif }, setDone, control.signal)
            : await makeSheet(doc, drawingId, { width, clear: clear.sheet, oneRow }, setDone, control.signal)
      if (control.signal.aborted) return
      const file = new File([blob], kind === 'video' ? `${name}.mp4` : kind === 'gif' ? `${name}.gif` : `${name} sprite sheet.png`, { type: blob.type })
      setMade(true)
      if (to === 'device') await saveBlob(file, file.name)
      else if (await onInsert!(file)) showToast('It’s in the note, under the drawing.')
      else throw new Error('Couldn’t put it in the note.')
      if (!control.signal.aborted) onClose()
    } catch (e) {
      if (e instanceof Stopped || control.signal.aborted) return
      console.warn('Couldn’t save the animation', e)
      setError((e as Error).message || 'Couldn’t save the animation.')
    } finally {
      if (work.current === control) setDone(null)
    }
  }

  return (
    <div className="canvas-export-back" onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={root} className="canvas-export" role="dialog" aria-modal="true" aria-label="Save the animation" tabIndex={-1}>
        <div className="canvas-export-head">
          <strong>Save the animation</strong>
          <button className="icon" onClick={onClose} aria-label="Close" title="Close">
            <X size={20} />
          </button>
        </div>
        <fieldset disabled={busy}>
          <div className="canvas-kinds" role="group" aria-label="As">
            {(['video', 'gif', 'sheet'] as const).map((k) => (
              <button key={k} className={k === kind ? 'on' : ''} aria-pressed={k === kind} onClick={() => (setKind(k), setError(null))}>
                {k === 'video' ? 'Video' : k === 'gif' ? 'GIF' : 'Sprite sheet'}
              </button>
            ))}
          </div>
          {kind === 'video' && wontVideo ? (
            <p>{wontVideo}</p>
          ) : (
            <>
              <label>
                {kind === 'sheet' ? 'Width of one frame' : 'Width'}
                <select value={width} onChange={(e) => setWidths({ ...widths, [kind]: Number(e.target.value) })}>
                  {choices[kind].map((w) => (
                    <option key={w} value={w}>
                      {w} px{grid && w === grid.w ? ' (exact size)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {kind === 'video' && (
                <label>
                  Play it
                  <select value={times} onChange={(e) => setTimes(Number(e.target.value))}>
                    {[1, 2, 5, 10, 20].map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? 'once' : `${n} times`}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {kind === 'sheet' && (
                <label>
                  Frames
                  <select value={oneRow ? 'row' : 'grid'} onChange={(e) => setOneRow(e.target.value === 'row')}>
                    <option value="grid">in a grid</option>
                    <option value="row">in one row</option>
                  </select>
                </label>
              )}
              {kind !== 'video' && (
                <label>
                  Without a background
                  <input type="checkbox" checked={clear[kind]} onChange={(e) => setClear({ ...clear, [kind]: e.target.checked })} />
                </label>
              )}
              <p>
                {tooBig
                  ? 'That’s too big for one picture. Choose a smaller size, or a grid.'
                  : sheet
                    ? `${frames.length} frames of ${cell.width} × ${cell.height} px, ${sheet.columns} across and ${sheet.rows} down. A held frame is there once.`
                    : `${size.width} × ${size.height} px, ${seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds)} seconds${kind === 'gif' ? ', going round' : ''}.`}
              </p>
            </>
          )}
        </fieldset>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {busy ? (
          <div className="canvas-export-actions">
            <progress value={done} aria-label="Making it" />
            <button disabled={made} onClick={() => (work.current?.abort(), (work.current = null), setDone(null))}>Stop</button>
          </div>
        ) : (
          <div className="canvas-export-actions">
            {onInsert && (
              <button disabled={tooBig || (kind === 'video' && Boolean(wontVideo))} onClick={() => void make('note')}>
                Put in this note
              </button>
            )}
            <button className="primary" disabled={tooBig || (kind === 'video' && Boolean(wontVideo))} onClick={() => void make('device')}>
              Save to device
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
