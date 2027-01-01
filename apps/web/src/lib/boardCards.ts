import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDue, type BoardCard } from '@nodaro/core'
import { api } from './api'

/** A to-do as the server sends it for the board, the timeline and the flow (server/tasks.ts). */
export interface Card extends BoardCard {
  noteId: string
  title: string
  folder: string[]
  /** the unfinished to-dos it comes after ('' for one in a locked note) */
  waits?: string[]
  /** (timeline and flow) everything it comes after */
  after?: { ref: string; text: string; done: boolean }[]
  /** (timeline and flow) how many open to-dos wait for it, however far down, also ones that aren't here */
  holds?: number
  /** (timeline and flow) it holds them up until you do something: finish it, answer the AI, take over what the AI dropped, or undo a loop */
  stuck?: 'todo' | 'question' | 'dropped' | 'loop'
  /** (timeline and flow) what it was made from: a to-do, or (`note`) a note like a plan; '' in a locked note */
  from?: { ref: string; text: string; done: boolean; note?: true }
}

/** its words on one line */
export const wordsOf = (c: Card) => (c.label ?? c.text).replace(/\s+/g, ' ')
/** how links name it, once it has an id */
export const refOf = (c: Card) => (c.id ? `${c.noteId}:${c.id}` : null)
/** how the server finds it */
export const placeOf = (c: Card) => ({ noteId: c.noteId, i: c.i, text: c.text })
export const datesOf = (c: Card) => (c.start && c.due ? `${formatDue(c.start)} – ${formatDue(c.due)}` : c.due ? `Due ${formatDue(c.due)}` : c.start ? `Starts ${formatDue(c.start)}` : 'No dates')

/** A key per card that lasts while its note is edited (its place in the note changes), so an open card stays open. */
export function lastingKeys(cards: Card[]): Map<Card, string> {
  const seen = new Map<string, number>()
  return new Map(
    cards.map((c) => {
      const k = `${c.noteId}:${c.id ?? `=${c.text}`}`
      const n = seen.get(k) ?? 0
      seen.set(k, n + 1)
      return [c, n ? `${k}#${n}` : k]
    }),
  )
}

/** The cards for a query of /api/board, asked for again every 10 seconds (not while `busy`: being dragged). */
export function useCards(query: string, what: string, busy: () => boolean) {
  const [data, setData] = useState<{ cards: Card[]; done: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** a list asked for before the last change would put a card back for a moment */
  const turn = useRef(0)
  const busyRef = useRef(busy)
  busyRef.current = busy
  const load = useCallback(async () => {
    const mine = ++turn.current
    try {
      const r = await api<{ cards: Card[]; done: number }>('GET', `/api/board?${query}`)
      if (mine !== turn.current) return
      // (the same again: nothing to draw anew)
      setData((was) => (was && JSON.stringify(was) === JSON.stringify(r) ? was : r))
      setError(null)
    } catch (e) {
      if (mine === turn.current) setError(`Couldn’t get ${what}: ${(e as Error).message}`)
    }
  }, [query, what])
  useEffect(() => {
    setData(null)
    void load()
    const again = () => !document.hidden && !busyRef.current() && void load()
    document.addEventListener('visibilitychange', again)
    const t = setInterval(again, 10_000)
    return () => (turn.current++, document.removeEventListener('visibilitychange', again), clearInterval(t))
  }, [load])
  /** a change is on its way: what was asked for before it doesn't count */
  const outdate = useCallback(() => void turn.current++, [])
  return { data, setData, error, load, outdate }
}
