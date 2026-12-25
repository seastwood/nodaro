import { useEffect, useRef } from 'react'
import { api } from './api'
import { closeBoard } from './board'
import { placeOf, wordsOf, type Card, type useCards } from './boardCards'
import { findTextFor } from './findText'
import { openItem } from './itemJump'
import { refuseIfReadOnly } from './readOnly'
import { showToast } from './toast'

interface Options extends Pick<ReturnType<typeof useCards>, 'setData' | 'load' | 'outdate'> {
  cards: Card[] | undefined
  /** lastingKeys(cards) */
  keys: Map<Card, string>
  /** the key of the one whose details are open */
  selected: string | null
  setSelected: (key: string | null) => void
  onOpenNote: (noteId: string, find?: string) => void
}

/** What the timeline and the flow can both do: open a to-do's details, change it, and link it to another. */
export function useCardEdits({ cards, keys, selected, setSelected, setData, load, outdate, onOpenNote }: Options) {
  const card = selected ? (cards?.find((c) => keys.get(c) === selected) ?? null) : null
  /** a link gives a to-do an id, and with it another key: found again by its place, so its details stay open */
  const moved = useRef<(ReturnType<typeof placeOf> & { key: string }) | null>(null)
  const open = useRef({ card, selected })
  open.current = { card, selected }
  useEffect(() => {
    const p = moved.current
    if (!p || !cards) return
    if (selected !== p.key) return void (moved.current = null)
    // (not by whether its old key is gone: another with the same words may have that one now)
    const c = cards.find((c) => c.id && c.noteId === p.noteId && c.i === p.i && c.text === p.text)
    if (!c) return
    moved.current = null
    setSelected(keys.get(c)!)
  }, [cards, keys, selected, setSelected])

  /** true when it worked */
  const send = async (path: string, body: object, meanwhile?: (c: Card) => Card, of?: Card): Promise<boolean> => {
    outdate()
    if (of && meanwhile) setData((d) => d && { ...d, cards: d.cards.map((c) => (c === of ? meanwhile(c) : c)) })
    let ok = true
    try {
      await api('POST', path, body)
    } catch (e) {
      ok = false
      showToast((e as Error).message)
    }
    const o = open.current
    if (ok && o.card && o.selected && !o.card.id) moved.current = { ...placeOf(o.card), key: o.selected }
    await load()
    return ok
  }
  /** Make `card` come after `other`. */
  const addAfter = async (card: Card, other: Card): Promise<boolean> => {
    if (refuseIfReadOnly(card.noteId) || (!other.id && refuseIfReadOnly(other.noteId))) return false
    return send('/api/board/after', { ...placeOf(card), after: placeOf(other) })
  }
  const removeAfter = async (card: Card, ref: string): Promise<boolean> => {
    return !refuseIfReadOnly(card.noteId) && (await send('/api/board/after', { ...placeOf(card), remove: ref }))
  }
  const markDone = async (card: Card): Promise<boolean> => {
    if (refuseIfReadOnly(card.noteId)) return false
    const ok = await send('/api/board/move', { ...placeOf(card), column: 'done' })
    if (ok) showToast(card.repeat && card.due ? 'Done – it moves to its next date' : `Done: ${wordsOf(card).slice(0, 80)}`)
    return ok
  }
  const openInNote = (c: Card) => {
    closeBoard()
    if (c.id) void openItem(c.noteId, c.id, { open: onOpenNote })
    else onOpenNote(c.noteId, findTextFor(c.text))
  }
  return { card, send, addAfter, removeAfter, markDone, openInNote }
}
