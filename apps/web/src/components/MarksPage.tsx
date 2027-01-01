import { useEffect, useMemo, useRef, useState } from 'react'
import { BookA, Check, Copy, FilePlus2, Highlighter, Layers, Loader2, Pencil, Search, Shuffle, Sparkles, Trash2, X } from 'lucide-react'
import { folderRules, noteReadOnly, shuffled, type NoteData } from '@nodaro/core'
import { writeTextClipboard } from '../editor/blockClipboard'
import { api } from '../lib/api'
import { isEncryptedNote } from '../lib/bookText'
import { MARK_COLORS, setOpenBook, type MarkColor } from '../lib/books'
import { makeCards } from '../lib/cardMaker'
import { useFeature } from '../lib/features'
import { openCardSource } from '../lib/itemJump'
import { errorText, trackJob, waitJob } from '../lib/jobs'
import { topLayer } from '../lib/layers'
import { readAgain, readMarks, type Mark, type NoteMarks, type SavedWord } from '../lib/marks'
import { closeMarks, marksPage, wordsChanged, type MarksTab } from '../lib/marksPage'
import { marksOf, marksStore } from '../lib/search'
import { isSyncConfigured } from '../lib/settings'
import { useStore } from '../lib/store'
import { openStudy } from '../lib/studyCount'
import { showToast } from '../lib/toast'
import { changeWord, lookUpWords, whyNoMeanings } from '../lib/words'
import { getWorkspace, unlockedFolders, useWorkspace } from '../lib/workspace'
import { AskAnswer, type AskResult } from './AskPanel'
import { SaveAsNoteDialog } from './SaveAsNoteDialog'

/** as many as are drawn at first, and with each "Show more" */
const PAGE = 200
/** the passages cut to this for a source's name under a summary */
const SHORT = 60
/** what your AI reads at once (server: POST /api/ai/highlights) */
const MOST_AI = 60_000

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, '')}…` : s)
const asHtml = (text: string) => {
  const p = document.createElement('p')
  p.textContent = text
  return p.outerHTML
}
const has = (q: string, ...texts: string[]) => texts.some((t) => t.toLowerCase().includes(q))

/**
 * Everything you highlighted, in every note and book, and the words you saved: a page over the app. To
 * look through, go back to where it was, make flash cards from, study, or have your AI sum up.
 */
export function MarksPage({ onOpenNote }: { onOpenNote: (id: string, find?: string) => void }) {
  const ws = useWorkspace()
  const tab = useStore(marksPage, (s) => s.tab)
  const cardsOn = useFeature('flashcards')
  const [found, setFound] = useState<Map<string, NoteMarks> | null>(null)
  const [failed, setFailed] = useState(0)
  const [step, setStep] = useState<{ done: number; of: number } | null>(null)
  const [query, setQuery] = useState('')
  const [color, setColor] = useState<MarkColor | null>(null)
  /** in a random order, to come across what you'd forgotten: each mark's place in it */
  const [mixed, setMixed] = useState<Map<string, number> | null>(null)
  const [most, setMost] = useState(PAGE)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const live = useRef(true)

  const notesHere = () => getWorkspace().notes.filter((n) => !n.trashedAt && !n.template)
  useEffect(() => {
    live.current = true
    if (!ws.loaded) return
    void readMarks(notesHere(), (done, of) => live.current && setStep({ done, of }), () => !live.current).then((r) => {
      if (!live.current) return
      setFound(r.found)
      setFailed(r.failed)
    })
    return () => void (live.current = false)
  }, [ws.loaded])
  /** a note's again, after a change in it */
  const again = async (noteId: string) => {
    const note = notesHere().find((n) => n.id === noteId)
    const now = note && (await readAgain(note))
    if (now && live.current) setFound((f) => f && new Map(f).set(noteId, now))
  }
  // a meaning that came in, or a word or highlight from a moment ago or another device
  const changed = useStore(wordsChanged, (s) => s)
  const counted = useStore(marksStore, (s) => s.n)
  const ready = found !== null
  useEffect(() => {
    if (ready && changed.noteId) void again(changed.noteId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changed, ready])
  /** the count each note was last read again for, so one that can't be read isn't tried over and over */
  const tried = useRef(new Map<string, string>())
  useEffect(() => {
    if (!found) return
    for (const n of notesHere()) {
      const count = marksOf(n.id)?.join()
      const has = found.get(n.id)
      if (!count || count === `${has?.marks.length ?? 0},${has?.words.length ?? 0}` || tried.current.get(n.id) === count) continue
      tried.current.set(n.id, count)
      void again(n.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counted, ready])

  useEffect(() => {
    closeBtn.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      // (a window open over it closes first)
      if (e.key !== 'Escape' || !topLayer()?.matches('.marks-page')) return
      e.stopPropagation()
      const box = e.target as HTMLElement
      // (a meaning being written is put back by its own box)
      if (box.matches?.('textarea')) return
      if (box.matches?.('.shelf-search input') && (box as HTMLInputElement).value) setQuery('')
      else closeMarks()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // (a note locked, archived or deleted meanwhile isn't shown any more) the latest note first
  const notes = useMemo(() => ws.notes.filter((n) => !n.trashedAt && !n.template && found?.has(n.id)).sort((a, b) => b.updatedAt - a.updatedAt), [ws.notes, found])
  const byId = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes])
  const rules = useMemo(() => folderRules(ws.folders), [ws.folders])
  const canWrite = (n: NoteData | undefined) => Boolean(n && !noteReadOnly(n, rules).readOnly)
  const title = (id: string) => byId.get(id)?.title || 'Untitled'

  const allMarks = useMemo(() => notes.flatMap((n) => found!.get(n.id)!.marks), [notes, found])
  const allWords = useMemo(() => notes.flatMap((n) => found!.get(n.id)!.words), [notes, found])
  const colors = MARK_COLORS.filter((c) => allMarks.some((m) => m.color === c))
  const onColor = color && colors.includes(color) ? color : null
  const q = query.trim().toLowerCase()
  const marks = useMemo(() => {
    const some = allMarks.filter((m) => (!onColor || m.color === onColor) && (!q || has(q, m.text, m.note, m.label, title(m.noteId))))
    return mixed ? some.sort((a, b) => (mixed.get(a.id) ?? 0) - (mixed.get(b.id) ?? 0)) : some
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allMarks, onColor, q, mixed, byId])
  const words = useMemo(
    () => allWords.filter((w) => !q || has(q, w.card.front, w.meaning, w.sentence, title(w.noteId))).sort((a, b) => a.card.front.localeCompare(b.card.front, undefined, { sensitivity: 'base' })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allWords, q, byId],
  )
  const shownTab: MarksTab = cardsOn ? tab : 'highlights'
  useEffect(() => setMost(PAGE), [shownTab, q, onColor, mixed])

  const go = (src: Mark['src']) => {
    // (words in the note itself: not under its book)
    if (!src.book) setOpenBook(src.noteId, null)
    openCardSource(src, undefined, onOpenNote)
  }
  const cards = (some: Mark[]) => {
    const { noteId, src, label } = some[0]
    onOpenNote(noteId)
    makeCards({ noteId, text: some.map((m) => (m.note ? `${m.text}\n(${m.note})` : m.text)).join('\n\n'), src: some.length === 1 ? src : { noteId }, title: [some.length === 1 && label, title(noteId)].filter(Boolean).join(' – ').slice(0, 80) })
  }

  // --- what they mean -------------------------------------------------------------------
  const blank = allWords.filter((w) => !w.meaning && !whyNoMeanings(w.noteId) && canWrite(byId.get(w.noteId)))
  const [looking, setLooking] = useState(false)
  const lookUp = async () => {
    setLooking(true)
    const wanted = groupBy(blank)
    let n = 0
    let why: string | null = null
    for (const [noteId, some] of wanted) {
      try {
        n += Object.keys(await lookUpWords(noteId, some)).length
        await again(noteId)
      } catch (e) {
        why = errorText(e)
      }
    }
    if (!live.current) return
    setLooking(false)
    if (why) showToast(`Your AI couldn’t look ${n ? 'all of them' : 'them'} up: ${why}`)
    else if (n < blank.length) showToast(n ? `Your AI knew ${n} of ${blank.length}. Press the pencil to write the others.` : 'Your AI didn’t know them. Press the pencil to write what they mean.')
  }
  const change = async (w: SavedWord, meaning: string | null) => {
    try {
      await changeWord(w.noteId, w.deckId, w.card.id, meaning)
      await again(w.noteId)
    } catch (e) {
      showToast(`That wasn’t saved: ${(e as Error).message}`)
    }
  }

  // --- summed up ------------------------------------------------------------------------
  const readable = marks.filter((m) => !isEncryptedNote(m.noteId))
  const [summed, setSummary] = useState<'busy' | { result: AskResult; of: string; notes: string[] } | null>(null)
  // (not once a note it's from is locked or gone)
  const summary = summed && summed !== 'busy' && !summed.notes.every((id) => byId.has(id)) ? null : summed
  const [saving, setSaving] = useState(false)
  const sumUp = async () => {
    // (no more than it reads is sent)
    let size = 0
    const some = readable.filter((m) => (size += m.text.length + m.note.length) - m.text.length - m.note.length < MOST_AI)
    setSummary('busy')
    try {
      const { jobId } = await api<{ jobId: string }>('POST', '/api/ai/highlights', { items: some.map((m) => ({ noteId: m.noteId, text: m.text, note: m.note, label: m.label })), unlocked: [...unlockedFolders.get().ids] })
      trackJob(jobId)
      const { result } = await waitJob(jobId)
      if (!live.current) return
      const answer = String(result?.answer ?? '')
      const used = Number(result?.used ?? some.length)
      const cited = new Set([...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))
      const sources = some.slice(0, used).flatMap((m, i) => (cited.has(i + 1) ? [{ n: i + 1, noteId: m.noteId, title: title(m.noteId), section: clip(m.text, SHORT), ...(m.src.book && m.src.cfi ? { place: { book: m.src.book, cfi: m.src.cfi } } : { find: m.src.find }) }] : []))
      const many = `${used} highlight${used === 1 ? '' : 's'}`
      setSummary({ notes: [...new Set(some.slice(0, used).map((m) => m.noteId))], result: { answer, sources }, of: used < readable.length ? `the first ${many} of ${readable.length}: that’s what your AI can read at once` : many })
    } catch (e) {
      if (!live.current) return
      setSummary(null)
      const why = errorText(e)
      if (why) showToast(`No summary was made: ${why}`)
    }
  }

  const mark = (m: Mark, named: boolean) => (
    <li key={m.id} className="mark-row">
      <i className={m.color ? undefined : 'other'} style={m.color ? { background: `var(--hl-${m.color})` } : undefined} role="img" aria-label={m.color ?? 'another colour'} />
      <button className="mark-open" onClick={() => go(m.src)} title={m.src.book ? 'Open the book there' : 'Open the note there'}>
        {(named || m.label) && <small>{[named && title(m.noteId), m.label].filter(Boolean).join(' · ')}</small>}
        <span>{m.text}</span>
        {m.note && <em>{m.note}</em>}
      </button>
      <button className="icon" aria-label="Copy this highlight" title="Copy" onClick={() => void writeTextClipboard(asHtml(m.text), m.text).then((ok) => showToast(ok ? 'Copied' : 'Couldn’t copy that'))}>
        <Copy size={15} />
      </button>
      {cardsOn && canWrite(byId.get(m.noteId)) && (
        <button className="icon" aria-label="Flash cards from this highlight" title="Flash cards from it" onClick={() => cards([m])}>
          <Layers size={15} />
        </button>
      )}
    </li>
  )
  const shown = marks.slice(0, most)
  const groups = mixed ? [] : [...groupBy(shown)]
  const count = shownTab === 'words' ? words.length : marks.length
  const any = allMarks.length + allWords.length > 0

  return (
    <div className="read-through marks-page" role="dialog" aria-modal="true" aria-label="Highlights and words">
      <header className="board-head">
        <Highlighter size={20} aria-hidden />
        <h2>{cardsOn ? 'Highlights & words' : 'Highlights'}</h2>
        <button ref={closeBtn} className="icon" onClick={closeMarks} aria-label="Close">
          <X size={20} />
        </button>
      </header>
      {found && any && (
        <div className="shelf-bar marks-bar">
          <label className="shelf-search">
            <Search size={15} aria-hidden />
            <input type="search" placeholder="Search these" aria-label="Search your highlights and words" value={query} autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
            {query && (
              <button type="button" className="icon" aria-label="Clear the search" onClick={() => setQuery('')}>
                <X size={14} />
              </button>
            )}
          </label>
          <div className="shelf-filters" role="group" aria-label="Show">
            {cardsOn &&
              (['highlights', 'words'] as const).map((t) => (
                <button key={t} aria-pressed={shownTab === t} onClick={() => marksPage.set((s) => ({ ...s, tab: t }))}>
                  {t === 'words' ? 'Words' : 'Highlights'} <small>{t === 'words' ? allWords.length : allMarks.length}</small>
                </button>
              ))}
            {shownTab === 'highlights' && colors.length > 1 && (
              <span className="marks-colors">
                {colors.map((c) => (
                  <button key={c} aria-pressed={onColor === c} aria-label={`Only ${c}`} title={`Only ${c}`} onClick={() => setColor(onColor === c ? null : c)}>
                    <i style={{ background: `var(--hl-${c})` }}>{onColor === c && <Check size={13} strokeWidth={3} aria-hidden />}</i>
                  </button>
                ))}
              </span>
            )}
          </div>
        </div>
      )}
      <div className="shelf-body" tabIndex={-1}>
        <div className="marks-list">
          {!found && (
            <p className="muted" role="status">
              <Loader2 size={14} className="spin" /> Looking through your notes…{step && step.of > 8 ? ` ${step.done} of ${step.of}` : ''}
            </p>
          )}
          {found && count > 0 && (
            <div className="marks-tools">
              {shownTab === 'highlights' ? (
                <>
                  <button aria-pressed={Boolean(mixed)} onClick={() => setMixed(mixed ? null : new Map(shuffled(allMarks).map((m, i) => [m.id, i])))} title="In a random order, to come across what you’d forgotten">
                    <Shuffle size={15} /> Shuffle
                  </button>
                  {isSyncConfigured() && readable.length > 0 && (
                    <button disabled={summary === 'busy'} onClick={() => void sumUp()} title="Your AI sums up the highlights shown here">
                      {summary === 'busy' ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />} {summary === 'busy' ? 'Summing up…' : 'Sum up with AI'}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button className="primary" onClick={() => openStudy(null, true)} title="Your words as flash cards: the ones that are due">
                    <Layers size={15} /> Study
                  </button>
                  {blank.length > 0 && (
                    <button disabled={looking} onClick={() => void lookUp()}>
                      {looking ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />} {looking ? 'Looking them up…' : `Look up ${blank.length} meaning${blank.length === 1 ? '' : 's'}`}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {shownTab === 'highlights' && summary && summary !== 'busy' && (
            <section className="marks-summary" aria-label="Summary">
              <header>
                <small>Summary of {summary.of}</small>
                <button onClick={() => setSaving(true)}>
                  <FilePlus2 size={15} /> Save as a note
                </button>
                <button className="icon" aria-label="Close the summary" onClick={() => setSummary(null)}>
                  <X size={16} />
                </button>
              </header>
              <AskAnswer result={summary.result} onOpen={onOpenNote} />
            </section>
          )}
          {found && !count && (
            <div className="shelf-empty">
              {shownTab === 'words' ? <BookA size={44} strokeWidth={1.3} aria-hidden /> : <Highlighter size={44} strokeWidth={1.3} aria-hidden />}
              <p>
                {(shownTab === 'words' ? allWords : allMarks).length
                  ? 'Nothing here has those words.'
                  : shownTab === 'words'
                    ? 'No words yet. Select a word in a note or a book and press Save word: it’s kept here with its sentence and its meaning, as a flash card.'
                    : 'No highlights yet. Select text in a note and press the highlighter, or choose a colour for selected text in a book.'}
              </p>
            </div>
          )}
          {shownTab === 'highlights' && mixed && <ul>{shown.map((m) => mark(m, true))}</ul>}
          {shownTab === 'highlights' &&
            groups.map(([id, some]) => {
              const all = marks.filter((m) => m.noteId === id)
              return (
                <section key={id}>
                  <h3>
                    <button className="marks-note" onClick={() => onOpenNote(id)}>
                      {title(id)}
                    </button>
                    {cardsOn && all.length > 1 && canWrite(byId.get(id)) && (
                      <button className="marks-cards" onClick={() => cards(all)} title="Flash cards or a quiz from these highlights, in this note">
                        <Layers size={14} /> Cards from {all.length}
                      </button>
                    )}
                  </h3>
                  <ul>{some.map((m) => mark(m, false))}</ul>
                </section>
              )
            })}
          {shownTab === 'words' && (
            <ul>
              {words.slice(0, most).map((w) => (
                <Word key={w.id} word={w} from={title(w.noteId)} editable={canWrite(byId.get(w.noteId))} onGo={() => go(w.card.src ?? { noteId: w.noteId })} onChange={(meaning) => change(w, meaning)} />
              ))}
            </ul>
          )}
          {count > most && <button onClick={() => setMost(most + PAGE)}>Show more ({count - most})</button>}
          {failed > 0 && (
            <p className="muted">
              {failed} note{failed === 1 ? '' : 's'} couldn’t be opened, so what’s marked in {failed === 1 ? 'it' : 'them'} isn’t here.
            </p>
          )}
        </div>
      </div>
      {saving && summary && summary !== 'busy' && (
        <SaveAsNoteDialog turns={[{ question: 'Summary of my highlights', answer: summary.result.answer, sources: summary.result.sources }]} about={{}} onClose={() => setSaving(false)} onOpen={onOpenNote} />
      )}
    </div>
  )
}

/** By note, in the order they come. */
function groupBy<T extends { noteId: string }>(list: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const x of list) {
    const some = out.get(x.noteId)
    if (some) some.push(x)
    else out.set(x.noteId, [x])
  }
  return out
}

/** A saved word: what it means (to change), and the sentence it was in, which goes back there. */
function Word({ word: w, from, editable, onGo, onChange }: { word: SavedWord; from: string; editable: boolean; onGo: () => void; onChange: (meaning: string | null) => Promise<void> }) {
  const [writing, setWriting] = useState<string | null>(null)
  const save = () => {
    const meaning = writing?.trim()
    setWriting(null)
    if (meaning !== undefined && meaning !== w.meaning) void onChange(meaning)
  }
  return (
    <li className="mark-row word-row">
      <div className="mark-open">
        <b>{w.card.front}</b>
        {writing === null ? (
          <span className={w.meaning ? undefined : 'muted'}>{w.meaning || 'No meaning yet'}</span>
        ) : (
          <textarea
            autoFocus
            rows={2}
            value={writing}
            aria-label={`What “${w.card.front}” means`}
            placeholder="What it means"
            onChange={(e) => setWriting(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), save())
              if (e.key === 'Escape') (e.stopPropagation(), setWriting(null))
            }}
          />
        )}
        <button className="word-from" onClick={onGo} title="Go to where it’s from">
          {w.sentence && <em>{w.sentence}</em>}
          <small>{[from, w.card.src?.label].filter((x, i, all) => x && all.indexOf(x) === i).join(' · ')}</small>
        </button>
      </div>
      {editable && (
        <>
          <button className="icon" aria-label={`Write what “${w.card.front}” means`} title="Write what it means" onClick={() => setWriting(w.meaning)}>
            <Pencil size={15} />
          </button>
          <button className="icon" aria-label={`Remove “${w.card.front}”`} title="Remove it from your words" onClick={() => window.confirm(`Remove “${w.card.front}” from your words? Its flash card goes too.`) && void onChange(null)}>
            <Trash2 size={15} />
          </button>
        </>
      )}
    </li>
  )
}
