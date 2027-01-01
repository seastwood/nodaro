import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type * as Y from 'yjs'
import { addCards, changeTries, isReady, markable, newTry, noteQuizzes, rightAnswers, withMarks, type QuizTry } from '@nodaro/core'
import { Results, Take, beginQuiz, canMark, dropDraft, hasDraft, marksFromYourAi } from '../editor/quiz'
import { announce } from '../lib/announce'
import { openCardSource } from '../lib/itemJump'
import { errorText } from '../lib/jobs'
import { topLayer } from '../lib/layers'
import { showToast } from '../lib/toast'

/** A chapter's quiz, taken over the book's page. It's the one in the book's note: the results are kept there. */
export function ChapterQuizSheet({ doc, noteId, title, label, onClose, onDone }: { doc: Y.Doc; noteId: string; title: string; label: string; onClose: () => void; onDone: () => void }) {
  const find = () => noteQuizzes(doc).find((q) => q.title === title && q.deckId && q.questions.some(isReady))
  const [quiz, setQuiz] = useState(find)
  const [step, setStep] = useState<'take' | 'results'>(() => (quiz?.tries.length && !hasDraft(quiz.deckId) ? 'results' : 'take'))
  const [marking, setMarking] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    alive.current = true
    const look = () => setQuiz(find())
    doc.on('update', look)
    box.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !topLayer()?.contains(box.current)) return
      e.stopImmediatePropagation()
      close.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      alive.current = false
      doc.off('update', look)
      window.removeEventListener('keydown', onKey, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, title])

  const ready = quiz?.questions.filter(isReady) ?? []
  const save = (change: (t: QuizTry[]) => QuizTry[]) => quiz && changeTries(doc, quiz.deckId, change)
  const askMarks = async (t: QuizTry) => {
    if (!quiz) return
    setMarking(true)
    setErr(null)
    try {
      const r = await marksFromYourAi(noteId, quiz.deckId, quiz.questions, t)
      if (r?.marks && !r.saved) save((all) => withMarks(all, t.id, r.marks!, r.by || 'Your AI'))
    } catch (e) {
      const why = errorText(e)
      if (alive.current && why) setErr(`Your AI couldn’t mark them: ${why} You can mark them yourself below.`)
    } finally {
      if (alive.current) setMarking(false)
    }
  }
  const tries = quiz?.tries.map((t) => markable(t, quiz.questions)) ?? []

  return createPortal(
    <div className="dialog-backdrop" onClick={onClose}>
      <div ref={box} tabIndex={-1} className="dialog make-cards chapter-quiz" role="dialog" aria-modal="true" aria-label={`Quiz on ${label}`} onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{label}</h2>
          <button type="button" className="icon" onClick={onClose} aria-label={step === 'take' ? 'Back to the book (your answers stay)' : 'Back to the book'}>
            <X size={20} />
          </button>
        </header>
        <div className="fc-deck quiz">
          {!quiz ? (
            <p className="fc-muted">This quiz isn’t in the book’s note any more.</p>
          ) : step === 'take' ? (
            <Take
              deckId={quiz.deckId}
              questions={ready}
              finish={(d) => {
                const t = newTry(ready.filter((q) => d.ids.includes(q.id)), d.said)
                dropDraft(quiz.deckId)
                if (!Object.keys(t.answers).length) return onClose()
                save((all) => [...all, t])
                onDone()
                setStep('results')
                box.current?.focus()
                announce('Done. Here’s how it went')
                if (Object.values(t.answers).some((a) => a.mark === undefined) && canMark(noteId)) void askMarks(t)
              }}
            />
          ) : (
            tries.length > 0 && (
              <>
                <Results
                  tries={tries}
                  questions={quiz.questions}
                  marking={marking}
                  err={err}
                  askAi={canMark(noteId) ? (t) => void askMarks(t) : null}
                  mark={(t, id, mark) => save((all) => all.map((x) => (x.id === t.id ? { ...x, answers: { ...x.answers, [id]: { said: x.answers[id].said, mark, by: 'you' } } } : x)))}
                  again={(only) => {
                    beginQuiz(quiz.deckId, only ?? ready.map((q) => q.id))
                    setStep('take')
                  }}
                  source={(q) => {
                    if (!q.src) return
                    onClose()
                    openCardSource(q.src, noteId)
                  }}
                  cards={(missed) => {
                    const name = `${title}: to learn`.slice(0, 80)
                    const r = addCards(doc, null, name, missed.map((q) => ({ front: q.q, back: [rightAnswers(q).join(', '), q.why].filter(Boolean).join('\n\n'), src: q.src })))
                    if (r?.added) showToast(`${r.added} flash card${r.added === 1 ? '' : 's'} added at the end of this book’s note`)
                  }}
                />
                <div className="fc-tools">
                  <button className="fc-primary" onClick={onClose}>
                    Back to the book
                  </button>
                </div>
              </>
            )
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
