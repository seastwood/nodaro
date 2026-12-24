/** Which control is next, going up, down, left or right on the screen (lib/controller.ts). */
export type Way = 'up' | 'down' | 'left' | 'right'
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

const holds = (a: Box, b: Box) => a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom

/** The index of the nearest box that way, or -1. Straight ahead beats nearer but off to the side. */
export function nextBox(from: Box, boxes: Box[], way: Way): number {
  const across = way === 'left' || way === 'right'
  const [lo, hi, lo2, hi2] = across ? (['left', 'right', 'top', 'bottom'] as const) : (['top', 'bottom', 'left', 'right'] as const)
  const sign = way === 'down' || way === 'right' ? 1 : -1
  const mid = (b: Box, a: 'x' | 'y') => (a === 'x' ? b.left + b.right : b.top + b.bottom) / 2
  const axis = across ? 'x' : 'y'
  let best = -1
  let least = Infinity
  boxes.forEach((b, i) => {
    const ahead = (mid(b, axis) - mid(from, axis)) * sign
    if (ahead < 2) return
    // a row's own buttons are beside it, never above or below
    if (!across && (holds(from, b) || holds(b, from))) return
    const gap = Math.max(0, sign === 1 ? b[lo] - from[hi] : from[lo] - b[hi])
    const aside = Math.max(0, b[lo2] - from[hi2], from[lo2] - b[hi2])
    const score = gap + ahead * 0.05 + aside * 3 + Math.abs(mid(b, across ? 'y' : 'x') - mid(from, across ? 'y' : 'x')) * 0.1
    if (score < least) {
      least = score
      best = i
    }
  })
  return best
}
