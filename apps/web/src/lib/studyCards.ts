import type * as Y from 'yjs'
import { answerInNote, isDue, isNewCard, noteDecks, noteDocName, shuffled, type Flashcard, type Grade, type NoteData } from '@nodaro/core'
import { cardTimesIn } from './search'
import { cardGoal } from './studyGoal'
import { countNew, newLeft, newToday, studyNotes } from './studyCount'
import { sync } from './sync'
import { getWorkspace } from './workspace'

/** The cards of a session across decks, read from their notes, and each answer saved in its card's own deck. */

/** A card in the session. Copied notes have the same deck and card ids, so its key has all three. */
export interface StudyCard {
  key: string
  noteId: string
  deckId: string
  deck: string
  card: Flashcard
}

const within = <T,>(p: Promise<T>, ms = 20_000) => {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error('it took too long to open')), ms)))]).finally(() => clearTimeout(t))
}

/** An open note's document; an encrypted one's only while its folder is unlocked. */
export async function openNote(id: string) {
  const { handle, close } = sync.open(noteDocName(id))
  try {
    await within(handle.loaded)
    if (handle.mode.kind === 'sealed' && !handle.mode.unlocked) throw new Error('its folder is locked')
    return { handle, close }
  } catch (e) {
    close()
    throw e
  }
}

/** Reads something out of each of these notes, a few at a time, up to date with the server when it can be reached. `failed`: how many couldn't be read. */
export async function eachNote<T>(notes: NoteData[], read: (doc: Y.Doc, noteId: string) => T, onStep: (done: number, of: number) => void, stopped: () => boolean): Promise<{ found: Map<string, T>; failed: number }> {
  await saving
  const found = new Map<string, T>()
  let failed = 0
  let done = 0
  const queue = [...notes]
  const worker = async () => {
    for (let n = queue.shift(); n && !stopped(); n = queue.shift()) {
      try {
        const { handle, close } = await openNote(n.id)
        try {
          await handle.settle(3000)
          found.set(n.id, read(handle.doc, n.id))
        } finally {
          close()
        }
      } catch {
        failed++
      }
      onStep(++done, notes.length)
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  return { found, failed }
}

/** Every card in these notes (`words`: only saved words). Notes known to have none aren't opened. */
export async function readDecks(notes: NoteData[], onStep: (done: number, of: number) => void, stopped: () => boolean, words = false): Promise<{ cards: StudyCard[]; failed: number }> {
  const todo = notes.filter((n) => cardTimesIn(n.id)?.length !== 0)
  const { found, failed } = await eachNote(
    todo,
    (doc, noteId) => noteDecks(doc).flatMap((d) => (words && !d.words ? [] : d.cards.map((card) => ({ key: `${noteId}/${d.deckId}/${card.id}`, noteId, deckId: d.deckId, deck: d.title, card })))),
    onStep,
    stopped,
  )
  // (a copied deck in the same note can have the same ids too: one of them)
  const cards = new Map(todo.flatMap((n) => found.get(n.id) ?? []).map((c) => [c.key, c]))
  return { cards: [...cards.values()], failed }
}

/** The cards for a session: those to repeat first, then today's new ones (`more`: that many on top). */
export function pickCards(all: StudyCard[], more = 0, now = Date.now()): { cards: StudyCard[]; newLeft: number } {
  const due = all.filter((c) => isDue(c.card, now))
  const fresh = due.filter((c) => isNewCard(c.card))
  // in the order they were written: a deck often builds up
  const chosen = fresh.slice(0, newLeft(newToday(now)) + more)
  return { cards: [...shuffled(due.filter((c) => !isNewCard(c.card))), ...shuffled(chosen)], newLeft: fresh.length - chosen.length }
}

let saving: Promise<unknown> = Promise.resolve()

/** Save an answer in the card's own deck, one after another. Rejects when it couldn't be. */
export function saveAnswer(c: StudyCard, shown: Flashcard, grade: Grade): Promise<void> {
  const save = saving.then(async () => {
    // (deleted, locked or made read only meanwhile)
    if (!studyNotes({ ...getWorkspace(), notes: getWorkspace().openNotes }, null).some((n) => n.id === c.noteId)) throw new Error('its note can’t be changed now')
    const { handle, close } = await openNote(c.noteId)
    try {
      const saved = answerInNote(handle.doc, c.deckId, { ...shown, id: c.card.id }, grade, Date.now(), cardGoal())
      if (saved === 'saved' && isNewCard(shown)) countNew()
    } finally {
      close()
    }
  })
  saving = save.catch(() => undefined)
  return save
}

/** Open these notes one by one so their cards and words are counted (lib/sync.ts does that with every note it opens). `counted`: no need to. */
export async function countNotes(ids: string[], counted: (id: string) => boolean = (id) => Boolean(cardTimesIn(id))) {
  const queue = [...ids]
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      if (counted(id)) continue
      try {
        const { handle, close } = await openNote(id)
        try {
          // (on a new device its text is still to come)
          await handle.settle()
          // (its files being encrypted: not stopped halfway)
          if (handle.files) await within(handle.files.run())
        } finally {
          close()
          // (kept if something else has it open)
          sync.destroy(handle)
        }
      } catch {
        /* counted when it's opened */
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
}
