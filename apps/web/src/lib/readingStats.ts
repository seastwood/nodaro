import type * as Y from 'yjs'

export type Time = { read: number; aloud: number; paced: number; distance: number }
export const emptyTime = (): Time => ({ read: 0, aloud: 0, paced: 0, distance: 0 })
export function addTime(a: Time, b: Time) {
  a.read += b.read
  a.aloud += b.aloud
  a.paced += b.paced
  a.distance += b.distance
  return a
}
export const statsMap = (doc: Y.Doc) => doc.getMap<Time>('readingStats')
export const localDay = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')

// One cumulative counter per device and local day. Never include metadata or a location.
export function recordTime(doc: Y.Doc, note: string, file: string, device: string, start: number, end: number, aloud: boolean, distance: number) {
  const map = statsMap(doc)
  for (let t = start; t < end; ) {
    const date = new Date(t)
    const key = [note, file, device, localDay(date)].join(' ')
    const until = Math.min(end, date.setHours(24, 0, 0, 0))
    const ms = until - t
    const delta = emptyTime()
    if (aloud) delta.aloud = ms
    else {
      delta.read = ms
      if (distance > 0) {
        delta.paced = ms
        delta.distance = (distance * ms) / (end - start)
      }
    }
    map.set(key, addTime(delta, map.get(key) ?? emptyTime()))
    t = until
  }
}

export function remaining(time: Time, progress: number | null) {
  return progress !== null && time.distance > 0 ? (time.paced * (1 - progress)) / time.distance : null
}

export class PageClock {
  private since = Date.now()
  private fraction?: number
  private speaking = false
  constructor(private save: (start: number, end: number, aloud: boolean, distance: number) => void) {}

  private finish(turn = false, distance = 0) {
    const now = Date.now()
    const ms = now - this.since
    if (this.speaking ? ms > 0 && ms <= 120000 : turn && ms >= 5000 && ms <= 120000) this.save(this.since, now, this.speaking, distance)
    this.since = now
  }

  reset() {
    this.finish()
  }

  speech(playing: boolean) {
    this.finish()
    this.speaking = playing
  }

  move(fraction: number | undefined, manual: boolean) {
    if (manual && fraction === this.fraction) return
    this.finish(manual && this.fraction !== undefined && fraction !== undefined, (fraction ?? 0) - (this.fraction ?? 0))
    this.fraction = fraction
  }
}
