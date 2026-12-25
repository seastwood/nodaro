/**
 * Nothing drops when the keyboard goes
 * ====================================
 *
 * Near the end of a note there's less left to scroll once the app is its full height again, so the browser pulls the
 * text down to fill the screen. Instead the note gets some empty room under it and stays exactly where it is. The room
 * goes as you scroll up, out of sight: only ever the part of it that isn't on the screen.
 */

const rooms = new WeakMap<HTMLElement, number>()
const waiting = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()
const watched = new WeakSet<HTMLElement>()
let held = 0

/** The extra room under what a scrolling box holds (px) */
export const roomOf = (box: HTMLElement) => rooms.get(box) ?? 0

export function setRoom(box: HTMLElement, px: number) {
  const was = roomOf(box)
  if (px <= 0 && !was) return
  // (never taken off to measure: the browser would scroll at once)
  const style = getComputedStyle(box)
  const own = (parseFloat(style.paddingBottom) || 0) - was
  // (padding taller than the box itself would push the box out of its place)
  const most = box.clientHeight - own - (parseFloat(style.paddingTop) || 0)
  const room = Math.max(0, Math.min(Math.ceil(px), most))
  if (room === was) return
  rooms.set(box, room)
  box.style.paddingBottom = room ? `${own + room}px` : ''
  if (!room || watched.has(box)) return
  watched.add(box)
  box.addEventListener('scroll', () => roomOf(box) && trimSoon(box), { passive: true })
}

/** How much room it takes to stay scrolled to `top`; `height`: of all it holds, with the `room` it has now. */
export const roomNeeded = (top: number, client: number, height: number, room: number) => (top <= 0 ? 0 : Math.min(room, Math.max(0, top + client - (height - room))))

/** Where it's scrolled to, as far as it goes without the room: what to go back to later, when that's gone. */
export const placeWithoutRoom = (box: HTMLElement) => Math.min(box.scrollTop, Math.max(0, box.scrollHeight - roomOf(box) - box.clientHeight))

/** Take away the room that isn't needed to stay where it is. */
export function trimRoom(box: HTMLElement) {
  const room = roomOf(box)
  if (room) setRoom(box, roomNeeded(box.scrollTop, box.clientHeight, box.scrollHeight, room))
}

/** …once it has stopped scrolling */
export function trimSoon(box: HTMLElement, ms = 200) {
  clearTimeout(waiting.get(box))
  waiting.set(
    box,
    setTimeout(() => (held > Date.now() ? trimSoon(box, held - Date.now()) : trimRoom(box)), ms),
  )
}

/** A note is about to be scrolled into its room: leave that be for so long (ms). */
export const holdRoom = (ms: number) => void (held = Date.now() + ms)

/** The keyboard takes `px` off these boxes: that much less room is needed (and room taller than the box would hold it open). */
export function giveUpRoom(boxes: Iterable<HTMLElement>, px: number, change: () => void) {
  const were = [...boxes].filter(roomOf).map((box) => ({ box, top: box.scrollTop }))
  change()
  for (const { box, top } of were) {
    setRoom(box, roomOf(box) - px)
    if (Math.abs(box.scrollTop - top) >= 1) box.scrollTop = top
  }
}

/** Do something that makes these boxes taller, with what's in them staying where it is on the screen. */
export function keepPlace(boxes: Iterable<HTMLElement>, change: () => void) {
  const were = [...boxes].map((box) => ({ box, top: box.scrollTop, tall: box.clientHeight }))
  change()
  for (const { box, top, tall } of were) {
    // (and some to spare, for the bars below)
    if (top > 0 && box.clientHeight > tall) setRoom(box, roomOf(box) + box.clientHeight - tall + 80)
    if (Math.abs(box.scrollTop - top) >= 1) box.scrollTop = top
    // (nothing scrolled, but how far down counts as the end has changed: the note's place is remembered again)
    if (top > 0) box.dispatchEvent(new Event('scroll'))
    // (a little later: bars that come back with the keyboard gone can still change its height)
    trimSoon(box, 500)
  }
}
