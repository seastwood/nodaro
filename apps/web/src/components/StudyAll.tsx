import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, FileText, Layers, Loader2, Plus, X } from 'lucide-react'
import type { Flashcard } from '@nodaro/core'
import { Study } from '../editor/flashcardStudy'
import { openCardSource } from '../lib/itemJump'
import { useFolderAccess } from '../lib/folderLock'
import { topLayer } from '../lib/layers'
import { NEW_A_DAY, closeStudy, studyNotes } from '../lib/studyCount'
import { pickCards, readDecks, saveAnswer, type StudyCard } from '../lib/studyCards'
import { showToast } from '../lib/toast'
import { getWorkspace, useWorkspace } from '../lib/workspace'

interface Round {
  n: number
  cards: StudyCard[]
  /** new cards beyond today's */
  newLeft: number
  /** notes that couldn't be read */
  failed: number
  /** is there any card at all? */
  any: boolean
}

/** The due flash cards of every note (or one folder's), one session over the app. Each answer goes into the card's own deck. */
export function StudyAll({ folderId, words = false, onOpenNote }: { folderId: string | null; /** only the words you saved */ words?: boolean; onOpenNote: (id: string, find?: string) => void }) {
  const ws = useWorkspace()
  const access = useFolderAccess()
  const folder = folderId ? ws.folders.find((f) => f.id === folderId && !f.trashedAt) : null
  const gone = Boolean(folderId && (!folder || access.lockedFolder(folderId)))
  const [round, setRound] = useState<Round | null>(null)
  const [step, setStep] = useState<{ done: number; of: number } | null>(null)
  const close = useRef<HTMLButtonElement>(null)
  /** the read going on: an older one that finishes later is dropped */
  const reading = useRef(0)

  const read = async (more = 0) => {
    const n = ++reading.current
    const stopped = () => reading.current !== n
    setRound(null)
    setStep(null)
    const { cards, failed } = await readDecks(studyNotes(getWorkspace(), folderId), (done, of) => !stopped() && setStep({ done, of }), stopped, words)
    if (!stopped()) setRound({ n, ...pickCards(cards, more), failed, any: cards.length > 0 })
  }
  useEffect(() => {
    if (ws.loaded && !gone) void read()
    return () => void reading.current++
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws.loaded])
  // deleted, or locked again: nothing of it stays on the screen
  useEffect(() => {
    if (gone && ws.loaded) closeStudy()
  }, [gone, ws.loaded])

  useEffect(() => {
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      // (a window open over it closes first)
      if (e.key !== 'Escape' || !topLayer()?.matches('.study-all')) return
      e.stopImmediatePropagation()
      closeStudy()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // a note locked, deleted or made read only meanwhile: its cards are left out
  const notes = useMemo(() => new Map(studyNotes(ws, folderId).map((n) => [n.id, n])), [ws, folderId])
  const byKey = useMemo(() => new Map(round?.cards.filter((c) => notes.has(c.noteId)).map((c) => [c.key, c])), [round, notes])
  const cards = useMemo((): Flashcard[] => [...byKey.values()].map((c) => ({ ...c.card, id: c.key })), [byKey])
  if (gone) return null

  const name = words ? 'Your words' : folder ? `Flash cards: ${folder.name}` : 'Flash cards'
  const title = (id: string) => notes.get(id)?.title || 'Untitled'
  const moreNew = round && round.newLeft > 0 && (
    <button onClick={() => void read(NEW_A_DAY)}>
      <Plus size={14} /> {Math.min(NEW_A_DAY, round.newLeft)} more new card{round.newLeft === 1 ? '' : 's'}
    </button>
  )
  const finish = (
    <button onClick={closeStudy}>
      <Check size={14} /> Finish
    </button>
  )
  return (
    <div className="read-through study-all" role="dialog" aria-modal="true" aria-label={name}>
      <header className="board-head">
        <Layers size={20} aria-hidden />
        <h2>{name}</h2>
        <button ref={close} className="icon" onClick={closeStudy} aria-label="Close">
          <X size={20} />
        </button>
      </header>
      <div className="study-body">
        <div className="fc-deck">
          {!round ? (
            <p className="fc-muted" role="status">
              <Loader2 size={14} className="spin" /> Getting your cards…{step && step.of > 8 ? ` ${step.done} of ${step.of} notes` : ''}
            </p>
          ) : round.cards.length ? (
            <Study
              key={round.n}
              cards={cards}
              save={(_all, a) => {
                const c = byKey.get(a.card.id)
                if (c) saveAnswer(c, a.card, a.grade).catch((e: Error) => showToast(`That answer wasn’t saved in “${title(c.noteId)}”: ${e.message}`))
              }}
              done={closeStudy}
              go={(src) => (closeStudy(), openCardSource(src, undefined, onOpenNote))}
              session={{
                from: (id) => {
                  const c = byKey.get(id)
                  return (
                    c && (
                      <button className="fc-icon study-from" title="Open the note this card is in" onClick={() => (closeStudy(), onOpenNote(c.noteId))}>
                        <FileText size={14} /> <span>{[c.deck, title(c.noteId)].filter(Boolean).join(' · ')}</span>
                      </button>
                    )
                  )
                },
                finished: (
                  <>
                    {moreNew}
                    {finish}
                  </>
                ),
              }}
            />
          ) : (
            <div className="fc-study fc-finished">
              <p>
                <strong>{round.any ? 'Nothing is due.' : 'No flash cards here yet.'}</strong>
              </p>
              <p className="fc-muted">{round.any ? 'Cards you got right come back in a day or more.' : 'Add a deck to a note with Flash cards in the toolbar.'}</p>
              <div className="fc-tools">
                {moreNew}
                {finish}
              </div>
            </div>
          )}
          {round && round.failed > 0 && (
            <p className="fc-muted">
              {round.failed} note{round.failed === 1 ? '' : 's'} couldn’t be opened, so any cards in {round.failed === 1 ? 'it' : 'them'} aren’t here.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
