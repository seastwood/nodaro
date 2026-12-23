/**
 * What a button drawn inside the note does when tapped or clicked – and only that: no cursor in the note, no
 * keyboard. On iPhone and iPad a click alone isn't enough: Safari puts the cursor in the text around the button
 * first, the keyboard comes up, and the page moving under it shut the menu that had just opened. So a finger's
 * tap is taken as it lifts, and the click that would follow it is cancelled.
 */
export function onTap(b: HTMLElement, act: () => void) {
  let start: { x: number; y: number } | null = null
  b.addEventListener('mousedown', (e) => e.preventDefault())
  b.addEventListener('touchstart', (e) => (start = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null), { passive: true })
  b.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0]
    const from = start
    start = null
    // (not cancelable: the page is scrolling)
    if (!from || !t || !e.cancelable) return
    e.preventDefault()
    // a drag or a scroll that ends on it isn't a tap
    if (Math.hypot(t.clientX - from.x, t.clientY - from.y) > 10) return
    e.stopPropagation()
    act()
  })
  b.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    act()
  })
}
