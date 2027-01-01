import { lazy, useEffect, useMemo, useRef, useState } from 'react'
import { ListChecks, X } from 'lucide-react'
import type * as Y from 'yjs'
import { BOOKS_FIELD, chapterChecks, chapterQuizTitle, checkChapters, isReady, noteQuizzes, quizLater, scoreOf } from '@nodaro/core'
import { announce } from '../lib/announce'
import { api } from '../lib/api'
import type { BookRef } from '../lib/askChat'
import { ensureBookText } from '../lib/bookText'
import { errorText, trackJob, waitJob } from '../lib/jobs'
import { showActionToast, showToast } from '../lib/toast'
import { unlockedFolders } from '../lib/workspace'
import { ChapterWatch, type Chapter, type Seen } from './chapterWatch'
import type { TocItem } from './foliate/view.js'
import { flatToc } from './words'

/**
 * A quiz about the chapter you just read
 * ======================================
 *
 * Switched on per book (core: chapterChecks). When a chapter has been read, a small card under the page offers one; turning
 * on puts it away. Only a tap on it asks your AI, which takes a while: you read on, and the card comes back when it's ready.
 * It's an ordinary quiz in the book's note, taken over the page (ChapterQuizSheet.tsx). One you leave for later is marked in Contents.
 */

export const ChapterQuizSheet = lazy(() => import('./ChapterQuizSheet').then((m) => ({ default: m.ChapterQuizSheet })))

interface Card {
  chapter: Chapter
  /** 'hint': it isn't switched on; said once on a device */
  step: 'hint' | 'ask' | 'ready'
  /** where in the book it came */
  at: number
}

const HINTED = 'nodaro.chapterQuizHint'

export function useChapterQuiz({ doc, noteId, bookRef, toc, able, readOnly, why }: { doc: Y.Doc; noteId: string; bookRef: BookRef | null; toc: TocItem[]; /** quizzes can be made from this book, and go in its note */ able: boolean; readOnly: boolean; /** why they can't */ why: string }) {
  const key = bookRef?.key
  const [checks, setChecks] = useState<{ on: boolean; later: number[] }>({ on: false, later: [] })
  const [card, setCard] = useState<Card | null>(null)
  const [making, setMaking] = useState<number | null>(null)
  const [open, setOpen] = useState<Chapter | null>(null)
  const watch = useMemo(() => new ChapterWatch(toc), [toc])
  // (spaces as the server has them: the quiz is found by its title)
  const chapters = useMemo(() => flatToc(toc).map(({ item, depth }) => ({ label: item.label?.replace(/\s+/g, ' ').trim() || 'Untitled', depth })), [toc])
  const alive = useRef(true)
  const page = useRef(0)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  useEffect(() => {
    if (!key) return
    const map = doc.getMap(BOOKS_FIELD)
    const read = () => setChecks(chapterChecks(doc, key))
    read()
    map.observe(read)
    return () => map.unobserve(read)
  }, [doc, key])

  const titleOf = (id: number) => chapterQuizTitle({ title: bookRef?.title ?? '', chapters }, id)
  /** the quiz about a chapter, once it has been made */
  const quizOf = (id: number) => noteQuizzes(doc).find((q) => q.deckId && q.title === titleOf(id) && q.questions.some(isReady))
  /** how the last try of each chapter's quiz went, in percent (for Contents) */
  const scores = () => {
    const quizzes = noteQuizzes(doc)
    const out = new Map<number, number>()
    if (quizzes.length)
      chapters.forEach(({ label }, id) => {
        // (a title takes a look at every chapter: only for those that can be it)
        if (!quizzes.some((q) => q.title.includes(label.slice(0, 20)))) return
        const last = quizzes.find((q) => q.title === titleOf(id))?.tries.at(-1)
        const s = last && scoreOf(last)
        if (s && !s.waiting) out.set(id, s.percent)
      })
    return out
  }

  /** the quiz can take a moment to come from the server after it's made */
  const arrives = (id: number) =>
    new Promise<boolean>((resolve) => {
      const look = () => quizOf(id) && end(true)
      const end = (there: boolean) => {
        clearTimeout(timer)
        doc.off('update', look)
        resolve(there)
      }
      const timer = setTimeout(() => end(false), 15_000)
      doc.on('update', look)
      look()
    })

  /** Take a chapter's quiz; the first time, have it made. */
  const start = async (chapter: Chapter) => {
    setCard((c) => (c?.chapter.id === chapter.id ? null : c))
    if (readOnly) return showToast(why)
    if (quizOf(chapter.id)) return setOpen(chapter)
    if (!able || !bookRef) return showToast(why)
    // (kept in Contents whatever happens: the app closed, no connection)
    quizLater(doc, bookRef.key, chapter.id, true)
    if (making !== null) return showToast('Another quiz is being made. This one is kept for later: it’s marked in Contents.')
    setMaking(chapter.id)
    showToast(`Making a quiz on “${chapter.label}”. You can go on reading; it says when it’s ready.`)
    try {
      await ensureBookText(noteId, bookRef)
      const { jobId } = await api<{ jobId: string }>('POST', '/api/ai/quiz', { noteId, book: { key: bookRef.key, chapter: chapter.id }, unlocked: [...unlockedFolders.get().ids] })
      trackJob(jobId)
      await waitJob(jobId)
      const there = await arrives(chapter.id)
      if (!alive.current || !there) return showToast(`The quiz on “${chapter.label}” is ready, in the book’s note`)
      setCard({ chapter, step: 'ready', at: page.current })
      announce(`The quiz on ${chapter.label} is ready`)
    } catch (e) {
      // (null: cancelled in Jobs)
      const text = errorText(e)
      if (text) showToast(`No quiz was made: ${text}`)
    } finally {
      if (alive.current) setMaking(null)
    }
  }

  /** A page is shown. `byVoice`: nobody is there to tap, so the card stays. */
  const see = (s: Seen, byVoice: boolean) => {
    const read = watch.see(s)
    page.current = s.from
    // (going on reading puts it away; the ready one stays a little longer, as it may come just as you turn)
    if (!byVoice) setCard((c) => (c && Math.abs(s.from - c.at) >= (c.step === 'ready' ? 4 : 1) ? null : c))
    if (!read || !able || making === read.id) return
    if (!checks.on) {
      if (localStorage.getItem(HINTED)) return
      localStorage.setItem(HINTED, '1')
      return setCard((c) => c ?? { chapter: read, step: 'hint', at: s.from })
    }
    const quiz = quizOf(read.id)
    if (quiz?.tries.length) return
    setCard((c) => (c?.step === 'ready' ? c : { chapter: read, step: quiz ? 'ready' : 'ask', at: s.from }))
    announce(`You finished ${read.label}. There’s a quiz on it, if you like.`)
  }

  return {
    on: checks.on,
    setOn: (on: boolean) => {
      if (!key) return
      checkChapters(doc, key, on)
      if (!on) setCard((c) => (c?.step === 'ready' ? c : null))
    },
    later: new Set(checks.later),
    /** the chapter an item of the contents is part of */
    chapterOf: (toc: number | undefined) => watch.chapterOf(toc),
    labelOf: (id: number) => chapters[id]?.label ?? '',
    titleOf,
    making,
    scores,
    start,
    see,
    card,
    /** put the card away; `keep`: marked in Contents, for another time */
    putAway: (keep: boolean) => {
      if (card?.step === 'hint') {
        setCard(null)
        return showToast('You can switch it on any time, under the sparkles at the top')
      }
      if (card && !keep && key) showActionToast('No quiz on this chapter', 'Stop offering', () => checkChapters(doc, key, false))
      if (card && key) quizLater(doc, key, card.chapter.id, keep)
      if (card && keep) showToast('Kept for later: it’s marked in Contents, and under the sparkles at the top')
      setCard(null)
    },
    /** the hint was taken: switched on, and this chapter is the first */
    accept: () => {
      if (!key || !card) return
      checkChapters(doc, key, true)
      setCard({ ...card, step: 'ask' })
    },
    open,
    close: () => setOpen(null),
    done: () => open && key && quizLater(doc, key, open.id, false),
  }
}

export function ChapterCard({ card, start, accept, putAway }: { card: Card; start: () => void; accept: () => void; putAway: (keep: boolean) => void }) {
  return (
    <div className="book-pill book-quiz-card" role="group" aria-label="Quiz on the chapter you read">
      <ListChecks size={17} aria-hidden />
      <span>{card.step === 'hint' ? 'Want a short quiz after each chapter?' : card.step === 'ready' ? `Quiz on “${card.chapter.label}” is ready` : `Quiz on “${card.chapter.label}”?`}</span>
      {card.step === 'hint' ? (
        <button onClick={accept}>Turn on</button>
      ) : (
        <>
          <button onClick={start}>Start</button>
          <button onClick={() => putAway(true)}>Later</button>
        </>
      )}
      <button className="icon" aria-label={card.step === 'hint' ? 'No quizzes' : 'No quiz on this chapter'} title="No, thanks" onClick={() => putAway(false)}>
        <X size={15} />
      </button>
    </div>
  )
}
