/**
 * What scrolling does to the phones' bottom bar (PhoneNav): down shrinks it, but scrolling up only
 * brings it back when it's quick, so reading back slowly leaves it out of the way.
 */

/** px down before the bar shrinks */
const DOWN = 28
/** px up, at least, before the bar can come back */
const UP = 64
/** …and how fast it has to be going: this many px within the last WINDOW ms (500px a second) */
const FAST = 50
const WINDOW = 100

export function navScroll() {
  const last = new WeakMap<object, number>()
  let run = 0
  let recent: { at: number; d: number }[] = []
  let box: object | null = null
  /** `el` has scrolled to `top` at `at` ms: what should the bar do? */
  return (el: object, top: number, at: number): 'shrink' | 'grow' | 'top' | null => {
    const before = last.get(el)
    last.set(el, top)
    if (before === undefined) return null
    const d = top - before
    // the same way as before: add it up; the other way (or another box): start again
    const on = el === box && Math.sign(d) === Math.sign(run)
    box = el
    run = on ? run + d : d
    recent = on ? recent.filter((s) => at - s.at < WINDOW) : []
    recent.push({ at, d })
    if (top <= 4) {
      run = 0
      return 'top'
    }
    if (run > DOWN) return 'shrink'
    if (run < -UP && recent.reduce((sum, s) => sum - s.d, 0) >= FAST) return 'grow'
    return null
  }
}
