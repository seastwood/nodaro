import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react'
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react'
import { Check, ChevronLeft, ChevronRight, CircleHelp, Copy, KeyRound, Layers, ListChecks, Loader2, Pencil, Plus, Printer, RotateCcw, Scissors, Sparkles, Trash2, X } from 'lucide-react'
import { addCards, isReady, markable, mergeQuestions, newId, newTry, readQuestions, readTries, rightAnswers, scoreOf, shownChoices, withMarks, writeQuestions, writeTries, type Mark, type QuizAnswer, type QuizQuestion, type QuizTry } from '@nodaro/core'
import { NoteContext } from '../drawing/DrawingNode'
import { announce } from '../lib/announce'
import { api } from '../lib/api'
import { isEncryptedNote } from '../lib/bookText'
import { openCardSource } from '../lib/itemJump'
import { errorText, trackJob, waitJob } from '../lib/jobs'
import { isSyncConfigured } from '../lib/settings'
import { showToast } from '../lib/toast'
import { unlockedFolders } from '../lib/workspace'
import { copyBlock } from './blockClipboard'
import { MakeWithAi } from './makeWithAi'
import { tap, useDragFromHandle } from './nodeCommon'

/**
 * A quiz in a note (core: quiz.ts; server: POST /api/ai/quiz and /api/ai/quiz/marks)
 * ==================================================================================
 *
 * Questions are written by hand, made from a deck's cards, or by your AI. It's taken right in the note,
 * a question at a time. Choices are marked at once, also offline; answers in your own words by your AI,
 * or by you. The last tries are kept in the note, so they sync.
 */

const QuizLink = lazy(() => import('./QuizLink'))

type Panel = 'take' | 'questions' | 'ai' | 'results' | null
interface Draft {
  ids: string[]
  at: number
  said: Record<string, string[]>
}
/** quizzes begun and not finished: still there after a look at another note, until the app closes */
const drafts = new Map<string, Draft>()

export const hasDraft = (deckId: string) => drafts.has(deckId)
export const dropDraft = (deckId: string) => void drafts.delete(deckId)
export const beginQuiz = (deckId: string, ids: string[]) => void drafts.set(deckId, { ids, at: 0, said: {} })

/** Can your AI mark the answers in this note? */
export const canMark = (noteId: string) => isSyncConfigured() && !isEncryptedNote(noteId)
/** Your AI's marks for what has none yet (null: nothing to mark). The server puts them in the note too, when the try is there (`saved`). */
export async function marksFromYourAi(noteId: string, deckId: string, questions: QuizQuestion[], t: QuizTry) {
  const items = questions.flatMap((q) => {
    const x = t.answers[q.id]
    return x && x.mark === undefined && !q.choices ? [{ id: q.id, q: q.q, answer: q.answer ?? '', said: x.said.join(' ') }] : []
  })
  if (!items.length) return null
  const { jobId } = await api<{ jobId: string }>('POST', '/api/ai/quiz/marks', { deck: { noteId, deckId }, tryId: t.id, items, unlocked: [...unlockedFolders.get().ids] })
  trackJob(jobId)
  return ((await waitJob(jobId)).result ?? null) as { marks?: Record<string, { mark: Mark; note?: string }>; saved?: boolean; by?: string } | null
}

const half = (n: number) => (n % 1 ? `${Math.floor(n) || ''}½` : String(n))

export function QuizView({ node, updateAttributes, editor, getPos }: ReactNodeViewProps) {
  const ctx = useContext(NoteContext)
  const wrapRef = useDragFromHandle<HTMLDivElement>()
  const a = node.attrs as { deckId: string; title: string; quiz: string; tries: string | null }
  const editable = editor.isEditable
  const questions = readQuestions(a.quiz)
  const ready = questions.filter(isReady)
  // (in a read-only note a quiz can be taken, but the result isn't kept)
  const [unsaved, setUnsaved] = useState<QuizTry[] | null>(null)
  const tries = ((!editable && unsaved) || readTries(a.tries)).map((t) => markable(t, questions))
  /** the quiz as it is in the note this moment: it may have changed since this was drawn (or while an AI was at work) */
  const stored = () => {
    const pos = getPos()
    const at = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null
    return (at?.type.name === 'flashcards' ? at.attrs : a) as typeof a
  }
  const saveQuestions = (change: (q: QuizQuestion[]) => QuizQuestion[]) => updateAttributes({ quiz: writeQuestions(change(readQuestions(stored().quiz))) })
  const saveTries = (change: (t: QuizTry[]) => QuizTry[]) =>
    editor.isEditable ? updateAttributes({ tries: writeTries(change(readTries(stored().tries))) }) : setUnsaved((t) => change(t ?? readTries(stored().tries)))
  const [panel, setPanel] = useState<Panel>(drafts.has(a.deckId) ? 'take' : questions.length || !editable ? null : 'questions')
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p))
  const [marking, setMarking] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const noteId = ctx?.noteId ?? null
  const canAsk = Boolean(noteId) && canMark(noteId!)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])

  /** Your AI marks what has no mark yet. The server puts the marks in the note, so they come even if you leave it. */
  const askMarks = async (t: QuizTry) => {
    if (!noteId) return
    setMarking(true)
    setErr(null)
    try {
      const r = await marksFromYourAi(noteId, a.deckId, questions, t)
      if (!alive.current || !r) return
      // (not in the note there: offline a moment ago, or a read-only one)
      if (!r.saved && r.marks) saveTries((all) => withMarks(all, t.id, r.marks!, r.by || 'Your AI'))
      announce('Your answers are marked')
    } catch (e) {
      const why = errorText(e)
      if (alive.current && why) setErr(`Your AI couldn’t mark them: ${why} You can mark them yourself below.`)
    } finally {
      if (alive.current) setMarking(false)
    }
  }

  const begin = (only?: string[]) => {
    beginQuiz(a.deckId, only ?? ready.map((q) => q.id))
    setPanel('take')
  }
  const finish = (d: Draft) => {
    const t = newTry(ready.filter((q) => d.ids.includes(q.id)), d.said)
    drafts.delete(a.deckId)
    if (!Object.keys(t.answers).length) return setPanel(null)
    saveTries((all) => [...all, t])
    setErr(null)
    setPanel('results')
    const s = scoreOf(t)
    announce(s.waiting ? `Done. ${s.waiting} answers still to be marked` : `Done. ${s.percent} percent`)
    if (s.waiting && canAsk) void askMarks(t)
  }
  const print = async (key: boolean) => {
    const { printQuiz } = await import('../lib/printNote')
    await printQuiz(a.title, ready, key).catch((e: Error) => e.name !== 'AbortError' && showToast(`Couldn’t print it: ${e.message}`))
  }
  const last = tries.at(-1)
  const score = last && scoreOf(last)

  return (
    <NodeViewWrapper ref={wrapRef} className="fc-block" data-drag-handle="">
      <div
        className="fc-deck quiz"
        data-deck={a.deckId}
        // a touch on a button doesn't take the cursor out of the box you're writing in, which is when it's saved
        onPointerUpCapture={(e) => {
          const box = document.activeElement
          if (e.pointerType !== 'mouse' && box instanceof HTMLTextAreaElement && e.currentTarget.contains(box) && (e.target as Element).closest('button')) box.blur()
        }}
      >
        <div className="fc-head">
          <ListChecks size={16} aria-hidden />
          <input className="fc-title" value={a.title} onChange={(e) => updateAttributes({ title: e.target.value })} placeholder="Quiz" aria-label="Quiz name" readOnly={!editable} />
          <span className="fc-count">
            {questions.length} question{questions.length === 1 ? '' : 's'}
            {score && !score.waiting && ` · last ${score.percent}%`}
          </span>
          {ctx && (
            <button className="fc-icon" title="Copy this quiz (paste it in any note)" aria-label="Copy quiz" {...tap(() => void copyBlock(editor, getPos(), ctx.doc))}>
              <Copy size={14} />
            </button>
          )}
          {ctx && editable && (
            <button className="fc-icon" title="Cut – to move it to another note" aria-label="Cut quiz" {...tap(() => void copyBlock(editor, getPos(), ctx.doc, true))}>
              <Scissors size={14} />
            </button>
          )}
        </div>
        <div className="fc-tools">
          <button className="fc-primary" disabled={!ready.length} {...tap(() => (panel === 'take' ? setPanel(null) : drafts.has(a.deckId) ? setPanel('take') : begin()))}>
            {panel === 'take' ? <X size={14} /> : <ListChecks size={14} />} {panel === 'take' ? 'Pause' : drafts.has(a.deckId) ? 'Go on' : 'Take the quiz'}
          </button>
          {tries.length > 0 && (
            <button className={panel === 'results' ? 'on' : ''} {...tap(() => toggle('results'))}>
              <Check size={14} /> Results
            </button>
          )}
          {editable && (
            <>
              <button className={panel === 'questions' ? 'on' : ''} {...tap(() => toggle('questions'))}>
                <Pencil size={14} /> Questions
              </button>
              <button className={panel === 'ai' ? 'on' : ''} {...tap(() => toggle('ai'))}>
                <Sparkles size={14} /> Make with AI
              </button>
            </>
          )}
        </div>
        {panel === 'take' && <Take key={a.deckId} deckId={a.deckId} questions={ready} finish={finish} />}
        {panel === 'results' && last && (
          <Results
            tries={tries}
            questions={questions}
            marking={marking}
            err={err}
            askAi={canAsk ? (t) => void askMarks(t) : null}
            mark={(t, id, mark) => saveTries((all) => all.map((x) => (x.id === t.id ? { ...x, answers: { ...x.answers, [id]: { said: x.answers[id].said, mark, by: 'you' } } } : x)))}
            again={begin}
            source={(q) => q.src && openCardSource(q.src, ctx?.noteId)}
            cards={
              ctx && editable
                ? (missed) => {
                    const title = `${a.title || 'Quiz'}: to learn`.slice(0, 80)
                    const r = addCards(ctx.doc, null, title, missed.map((q) => ({ front: q.q, back: [rightAnswers(q).join(', '), q.why].filter(Boolean).join('\n\n'), src: q.src })))
                    if (r?.added) showToast(`${r.added} flash card${r.added === 1 ? '' : 's'} added at the end of this note, in “${title}”`)
                  }
                : null
            }
          />
        )}
        {panel === 'questions' && editable && (
          <>
            <Questions questions={questions} save={saveQuestions} />
            {canAsk && noteId && a.deckId && <Suspense fallback={null}><QuizLink key={noteId + ':' + a.deckId} note={noteId} deck={a.deckId} /></Suspense>}
            {ready.length > 0 && (
              <div className="fc-tools">
                <button title="The questions, with room to write the answers" {...tap(() => void print(false))}>
                  <Printer size={14} /> Print
                </button>
                <button title="The questions with their answers, for whoever marks it" {...tap(() => void print(true))}>
                  <KeyRound size={14} /> Print the answers
                </button>
              </div>
            )}
          </>
        )}
        {panel === 'ai' && editable && (
          <MakeWithAi
            what="questions"
            add={(made) => {
              const r = mergeQuestions(readQuestions(stored().quiz), readQuestions(made))
              if (r.added) updateAttributes({ quiz: writeQuestions(r.questions) })
              return r.added
            }}
            deck={noteId && a.deckId ? { noteId, deckId: a.deckId } : null}
            avoid={questions.map((q) => q.q)}
            title={a.title}
            setTitle={(t) => !a.title && updateAttributes({ title: t })}
            done={() => setPanel('questions')}
          />
        )}
      </div>
    </NodeViewWrapper>
  )
}

/** The questions, one at a time; you can go back and change an answer until you finish. */
export function Take({ deckId, questions, finish }: { deckId: string; questions: QuizQuestion[]; finish: (d: Draft) => void }) {
  const [draft, setDraft] = useState<Draft>(() => drafts.get(deckId) ?? { ids: questions.map((q) => q.id), at: 0, said: {} })
  useEffect(() => void drafts.set(deckId, draft), [deckId, draft])
  const box = useRef<HTMLDivElement>(null)
  // (one deleted meanwhile is skipped)
  const all = draft.ids.flatMap((id) => questions.find((q) => q.id === id) ?? [])
  const at = Math.min(draft.at, all.length - 1)
  const q = all[at]
  const moved = useRef(false)
  // on to the next one: the keys go on from there, and it's read aloud
  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    box.current?.querySelector<HTMLElement>('.quiz-q')?.focus({ preventScroll: true })
    if ((box.current?.getBoundingClientRect().top ?? 0) < 60) box.current?.scrollIntoView({ block: 'nearest' })
  }, [at])
  if (!q) return <p className="fc-muted">These questions aren’t in the quiz any more.</p>
  const said = draft.said[q.id] ?? []
  const say = (s: string[]) => setDraft((d) => ({ ...d, said: { ...d.said, [q.id]: s } }))
  const go = (to: number) => {
    moved.current = true
    setDraft((d) => ({ ...d, at: to }))
  }
  const left = all.filter((x) => !draft.said[x.id]?.some((s) => s.trim())).length
  const end = () => {
    if (left && !window.confirm(`${left} question${left === 1 ? ' has' : 's have'} no answer yet. Finish anyway?`)) return
    finish(draft)
  }
  const many = (q.right?.length ?? 0) > 1
  return (
    <div className="fc-study quiz-take" ref={box}>
      <div className="fc-progress">
        <span>
          Question {at + 1} of {all.length}
        </span>
        <progress max={all.length} value={all.length - left} aria-label={`${all.length - left} of ${all.length} answered`} />
      </div>
      <p className="quiz-q" tabIndex={-1}>
        {q.q}
      </p>
      {q.choices ? (
        <div className="quiz-choices" role={many ? 'group' : 'radiogroup'} aria-label="Choices">
          {many && <p className="fc-muted">More than one is right.</p>}
          {shownChoices(q).map(({ text: c }, i) => {
            const on = said.includes(c)
            return (
              <button key={i} role={many ? 'checkbox' : 'radio'} aria-checked={on} className={on ? 'on' : ''} {...tap(() => say(many ? (on ? said.filter((s) => s !== c) : [...said, c]) : [c]))}>
                <b aria-hidden>{String.fromCharCode(65 + i)}</b> <span>{c}</span>
              </button>
            )
          })}
        </div>
      ) : (
        <textarea key={q.id} rows={3} value={said[0] ?? ''} maxLength={2000} placeholder="Your answer" aria-label="Your answer" onChange={(e) => say([e.target.value])} />
      )}
      <div className="fc-answer">
        <button disabled={at === 0} {...tap(() => go(at - 1))}>
          <ChevronLeft size={16} /> Back
        </button>
        {at < all.length - 1 ? (
          <button className="fc-primary" {...tap(() => go(at + 1))}>
            Next <ChevronRight size={16} />
          </button>
        ) : (
          <button className="fc-primary" {...tap(end)}>
            <Check size={16} /> Finish
          </button>
        )}
      </div>
    </div>
  )
}

const MARKS: [Mark, string][] = [
  [1, 'Right'],
  [0.5, 'Partly'],
  [0, 'Wrong'],
]

export function Results({ tries, questions, marking, err, askAi, mark, again, source, cards }: { tries: QuizTry[]; questions: QuizQuestion[]; marking: boolean; err: string | null; askAi: ((t: QuizTry) => void) | null; mark: (t: QuizTry, id: string, m: Mark) => void; again: (only?: string[]) => void; source: (q: QuizQuestion) => void; cards: ((missed: QuizQuestion[]) => void) | null }) {
  const [pick, setPick] = useState<string | null>(null)
  const t = tries.find((x) => x.id === pick) ?? tries.at(-1)!
  const s = scoreOf(t)
  const asked = questions.filter((q) => t.answers[q.id])
  const missed = asked.filter((q) => (t.answers[q.id].mark ?? 1) < 1 && isReady(q))
  return (
    <div className="fc-study quiz-results">
      <div className="quiz-score" role="status">
        <strong>{s.waiting === s.of ? '…' : `${s.percent}%`}</strong>
        <span>
          {half(s.points)} of {s.of - s.waiting} right
          {s.waiting > 0 && ` · ${s.waiting} to be marked`}
        </span>
        {tries.length > 1 && (
          <select value={t.id} onChange={(e) => setPick(e.target.value)} aria-label="Which try">
            {[...tries].reverse().map((x) => (
              <option key={x.id} value={x.id}>
                {new Date(x.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · {scoreOf(x).percent}%
              </option>
            ))}
          </select>
        )}
      </div>
      {marking && (
        <p className="fc-muted">
          <Loader2 size={14} className="spin" /> Your AI is marking what you wrote. You can leave this note; the marks go in it when they’re done.
        </p>
      )}
      {err && <p className="fc-error">{err}</p>}
      {!marking && s.waiting > 0 && !err && <p className="fc-muted">{askAi ? 'Some answers have no mark yet.' : 'Compare what you wrote with the answer, and mark it yourself.'}</p>}
      <div className="fc-tools">
        {!marking && s.waiting > 0 && askAi && (
          <button className="fc-primary" {...tap(() => askAi(t))}>
            <Sparkles size={14} /> Mark with AI
          </button>
        )}
        <button {...tap(() => again())}>
          <RotateCcw size={14} /> Take it again
        </button>
        {missed.length > 0 && missed.length < questions.length && (
          <button {...tap(() => again(missed.map((q) => q.id)))}>
            <RotateCcw size={14} /> Only what I missed ({missed.length})
          </button>
        )}
        {missed.length > 0 && cards && (
          <button title="A deck at the end of this note, to study what you missed" {...tap(() => cards(missed))}>
            <Layers size={14} /> Flash cards of what I missed
          </button>
        )}
      </div>
      <ol className="quiz-review">
        {asked.map((q) => (
          <Reviewed key={q.id} q={q} a={t.answers[q.id]} mark={(m) => mark(t, q.id, m)} source={q.src ? () => source(q) : null} />
        ))}
      </ol>
    </div>
  )
}

function Reviewed({ q, a, mark, source }: { q: QuizQuestion; a: QuizAnswer; mark: (m: Mark) => void; source: (() => void) | null }) {
  const word = a.mark === undefined ? 'Not marked yet' : MARKS.find(([m]) => m === a.mark)![1]
  return (
    <li className={a.mark === undefined ? '' : a.mark === 1 ? 'right' : a.mark ? 'partly' : 'wrong'}>
      <p className="quiz-asked">
        <span className="quiz-mark" role="img" aria-label={word} title={word}>
          {a.mark === undefined ? <CircleHelp size={16} /> : a.mark === 1 ? <Check size={16} /> : a.mark ? '½' : <X size={16} />}
        </span>
        {q.q}
      </p>
      <p>
        <span className="fc-muted">You:</span> {a.said.join(', ') || <em>no answer</em>}
      </p>
      {(a.mark !== 1 || !q.choices) && (
        <p>
          <span className="fc-muted">Answer:</span> {rightAnswers(q).join(', ')}
        </p>
      )}
      {a.note && <p>{a.note}</p>}
      {q.why && <p className="fc-muted">{q.why}</p>}
      {(!q.choices && a.said.length > 0) || source ? (
        <div className="fc-tools">
          {!q.choices &&
            a.said.length > 0 &&
            MARKS.map(([m, label]) => (
              <button key={m} className={`fc-icon${a.mark === m ? ' on' : ''}`} aria-pressed={a.mark === m} title={a.mark === m ? (a.by === 'you' ? 'Marked by you' : a.by ? `Marked by ${a.by}` : 'The same words as the answer') : `Mark it as ${label.toLowerCase()}`} {...tap(() => mark(m))}>
                {label}
              </button>
            ))}
          {source && (
            <button className="fc-icon" {...tap(source)}>
              Where it’s from
            </button>
          )}
        </div>
      ) : null}
    </li>
  )
}

/** The questions to write and change. */
function Questions({ questions, save }: { questions: QuizQuestion[]; save: (change: (q: QuizQuestion[]) => QuizQuestion[]) => void }) {
  /** the one being written: in the note once there's something in it */
  const [fresh, setFresh] = useState<QuizQuestion | null>(null)
  const start = (choices: boolean) => setFresh({ id: newId(), q: '', ...(choices ? { choices: ['', '', '', ''], right: [] } : { answer: '' }) })
  const shown = fresh && !questions.some((q) => q.id === fresh.id) ? [...questions, fresh] : questions
  return (
    <div className="fc-list">
      {shown.length > 0 && (
        <ol className="quiz-edit">
          {shown.map((q, i) => (
            <QuestionRow
              key={q.id}
              q={q}
              n={i + 1}
              isNew={q.id === fresh?.id}
              change={(next) => {
                if (questions.some((x) => x.id === next.id)) return save((all) => all.map((x) => (x.id === next.id ? next : x)))
                setFresh(next)
                if (next.q || next.answer || next.choices?.some(Boolean)) save((all) => [...all.filter((x) => x.id !== next.id), next])
              }}
              remove={() => (fresh?.id === q.id && setFresh(null), save((all) => all.filter((x) => x.id !== q.id)))}
            />
          ))}
        </ol>
      )}
      <div className="fc-tools">
        <button className={questions.length ? '' : 'fc-primary'} {...tap(() => start(true))}>
          <Plus size={14} /> With choices
        </button>
        <button {...tap(() => start(false))}>
          <Plus size={14} /> In your own words
        </button>
      </div>
    </div>
  )
}

/** One question: written here, saved when you leave a box (not on every key). */
function QuestionRow({ q, n, isNew, change, remove }: { q: QuizQuestion; n: number; isNew: boolean; change: (q: QuizQuestion) => void; remove: () => void }) {
  const [now, setNow] = useState(q)
  const same = JSON.stringify(q)
  useEffect(() => setNow(JSON.parse(same) as QuizQuestion), [same])
  const first = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (isNew) first.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const commit = (next = now) => JSON.stringify(next) !== same && change(next)
  const right = new Set(now.right ?? [])
  const dropChoice = (i: number) =>
    commit({ ...now, choices: now.choices!.filter((_, x) => x !== i), right: [...right].filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)) })
  const missing = !now.q.trim() ? 'Write the question.' : isReady(now) ? '' : now.choices ? 'Write at least two choices, and tick the right one.' : 'Write the answer.'
  return (
    <li>
      <div className="quiz-row">
        <textarea ref={first} rows={1} value={now.q} maxLength={2000} placeholder="Question" aria-label={`Question ${n}`} onChange={(e) => setNow({ ...now, q: e.target.value })} onBlur={() => commit()} />
        <button className="fc-icon" aria-label={`Delete question ${n}`} title="Delete question" {...tap(remove)}>
          <Trash2 size={14} />
        </button>
      </div>
      {now.choices ? (
        <>
          {now.choices.map((c, i) => (
            <div className="quiz-row" key={i}>
              <input
                type="checkbox"
                className="fc-check"
                checked={right.has(i)}
                aria-label={`Choice ${i + 1} of question ${n} is right`}
                title="This one is right"
                onChange={(e) => {
                  const next = { ...now, right: e.target.checked ? [...right, i].sort((x, y) => x - y) : [...right].filter((x) => x !== i) }
                  setNow(next)
                  commit(next)
                }}
              />
              <textarea rows={1} value={c} maxLength={2000} placeholder={`Choice ${i + 1}`} aria-label={`Choice ${i + 1} of question ${n}`} onChange={(e) => setNow({ ...now, choices: now.choices!.map((x, k) => (k === i ? e.target.value : x)) })} onBlur={() => commit()} />
              {now.choices!.length > 2 && (
                <button className="fc-icon" aria-label={`Delete choice ${i + 1} of question ${n}`} title="Delete choice" {...tap(() => dropChoice(i))}>
                  <X size={14} />
                </button>
              )}
            </div>
          ))}
          {now.choices.length < 8 && (
            <button className="fc-icon quiz-more" {...tap(() => setNow({ ...now, choices: [...now.choices!, ''] }))}>
              <Plus size={14} /> Choice
            </button>
          )}
        </>
      ) : (
        <textarea rows={1} value={now.answer ?? ''} maxLength={2000} placeholder="Answer (several that count: put “ / ” between them)" aria-label={`Answer to question ${n}`} onChange={(e) => setNow({ ...now, answer: e.target.value })} onBlur={() => commit()} />
      )}
      <textarea rows={1} value={now.why ?? ''} maxLength={2000} placeholder="Why (optional, shown once it’s marked)" aria-label={`Why, for question ${n}`} onChange={(e) => setNow({ ...now, why: e.target.value })} onBlur={() => commit()} />
      {missing && <p className="fc-muted">Not asked yet: {missing}</p>}
    </li>
  )
}
