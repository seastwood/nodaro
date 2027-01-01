import { LEAN_FROM, SHADE, type Stroke } from '@nodaro/core'
import { settings } from '../lib/settings'

/**
 * How the pen is held, saved beside a stroke's points (core's tilt.ts): how far a pencil leans, and how far
 * a marker or highlighter is rolled.
 *
 * Only an Apple Pencil Pro says how far it's rolled. Where the browser doesn't pass that on (a `twist` that
 * is always 0), the iPad app does, as `nodaro:pencil-roll` events (SceneDelegate.swift).
 */

const degrees = (rad: number) => (rad * 180) / Math.PI

/** How far a pen leans, in degrees from upright. */
export function leanOf(e: Pick<PointerEvent, 'tiltX' | 'tiltY'> & { altitudeAngle?: number }): number {
  const [x, y] = [e.tiltX || 0, e.tiltY || 0].map((a) => Math.tan((Math.min(89, Math.abs(a)) * Math.PI) / 180))
  // (older ones say only this; and an altitude of 0 is one that isn't known)
  const byTilt = degrees(Math.atan(Math.hypot(x, y)))
  const byAltitude = e.altitudeAngle ? 90 - degrees(e.altitudeAngle) : 0
  return Math.round(Math.min(90, Math.max(0, byTilt, byAltitude)))
}

/** the roll the app last told of, and when the pen last came down with one */
let told: number | null = null
let landed = 0
/** this browser tells of it itself */
let twists = false
if (typeof window !== 'undefined')
  window.addEventListener('nodaro:pencil-roll', (e) => {
    const { angle, down } = (e as CustomEvent<{ angle: number; down?: boolean }>).detail
    told = turn(angle)
    if (down) landed = Date.now()
  })
const turn = (a: number) => ((Math.round(a) % 360) + 360) % 360

function rollOf(e: PointerEvent): number | null {
  if (e.twist) twists = true
  return twists ? turn(e.twist) : told
}

/** Call after each point is put on a stroke, with the event it came from. */
export function addAngles(s: Stroke, e: PointerEvent) {
  if (e.pointerType !== 'pen') return
  const n = s.pts.length / 3
  if (s.tool === 'pencil' && settings.get().tiltShading !== false) {
    s.shade ??= settings.get().shadeLevel ?? SHADE
    ;(s.tilt ??= []).push(leanOf(e))
  } else if ((s.tool === 'marker' || s.tool === 'highlighter') && settings.get().rollTip !== false) {
    const roll = rollOf(e)
    if (roll === null) return
    // (the app's word comes a moment after the pen: the first points had the roll of the stroke before)
    if (!s.roll || (!twists && n < 12 && landed >= (s.t ?? 0))) s.roll = Array(n).fill(roll)
    else s.roll.push(roll)
  }
}

/** The stroke became a clean shape: other points. */
export function dropAngles(s: Stroke) {
  delete s.tilt
  delete s.shade
  delete s.roll
}

/** The stroke is finished: a pencil that never leaned enough to shade needs no angles. */
export function settleAngles(s: Stroke) {
  if (s.tilt?.some((a) => a > LEAN_FROM)) return
  delete s.tilt
  delete s.shade
}
