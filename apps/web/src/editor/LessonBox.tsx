import { useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, Play, RotateCcw, Square } from 'lucide-react'
import { attachmentBlob } from '../lib/attachments'
import { decodeText } from '../lib/filePage'
import { LESSON_ESCAPE, LESSON_READY, LESSON_SANDBOX, MAX_LESSON, canRunLessons, lessonPage } from '../lib/lesson'
import { tap } from './nodeCommon'

/** A lesson or game in the note: nothing of it runs until you tap Start (lib/lesson.ts: how it's shut in). */
export default function LessonBox({ attachmentId, name }: { attachmentId: string; name: string }) {
  const [page, setPage] = useState<string | null>(null)
  const [run, setRun] = useState(0)
  const [error, setError] = useState('')
  const [full, setFull] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const fullButton = useRef<HTMLButtonElement>(null)
  const title = name.replace(/\.[^.]+$/, '') || 'Lesson'

  const start = async () => {
    setError('')
    try {
      if (!canRunLessons()) throw new Error('Update the Nodaro app on this device to play lessons.')
      const blob = await attachmentBlob(attachmentId)
      if (!blob) throw new Error('This lesson hasn’t been downloaded to this device yet. Try again when you’re online.')
      if (blob.size > MAX_LESSON) throw new Error('This file is too big to play here (25 MB at most).')
      setPage(lessonPage(decodeText(await blob.arrayBuffer())))
      setRun((n) => n + 1)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const stop = () => {
    setFull(false)
    setPage(null)
  }
  // another file in its place: never run without a tap
  useEffect(() => stop, [attachmentId])

  useEffect(() => {
    if (page === null) return
    // (where the app's own address allows no scripts in a page, like the demo website, nothing would show)
    const timer = setTimeout(() => (setError('This lesson can’t run here.'), stop()), 8000)
    const heard = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow?.[0]) return
      if (e.data === LESSON_READY) clearTimeout(timer)
      if (e.data === LESSON_ESCAPE) setFull(false)
    }
    window.addEventListener('message', heard)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('message', heard)
    }
  }, [page, run])

  // over everything, without moving the frame in the page (that would start the lesson again)
  useEffect(() => {
    const el = box.current
    if (!full || !el) return
    el.setAttribute('popover', 'manual')
    el.showPopover?.()
    fullButton.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      setFull(false)
    }
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      el.removeAttribute('popover')
    }
  }, [full])

  return (
    <div ref={box} className={`lesson${full ? ' lesson-full' : ''}`} role="group" aria-label={title} contentEditable={false}>
      {page === null ? (
        <button className="lesson-start" {...tap(() => void start())}>
          <span className="lesson-play" aria-hidden="true">
            <Play size={26} />
          </span>
          <strong>{title}</strong>
          <span>Tap to start. It can’t see your notes.</span>
        </button>
      ) : (
        <>
          <div className="lesson-bar">
            <strong>{title}</strong>
            <button {...tap(() => setRun((n) => n + 1))} aria-label="Start again" title="Start again">
              <RotateCcw size={16} />
            </button>
            <button ref={fullButton} {...tap(() => setFull(!full))} aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'}>
              {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button {...tap(stop)} aria-label="Stop" title="Stop">
              <Square size={16} />
            </button>
          </div>
          <iframe key={run} ref={frame} sandbox={LESSON_SANDBOX} srcDoc={page} title={title} referrerPolicy="no-referrer" />
        </>
      )}
      {error && (
        <div className="drawing-error" role="alert">
          {error}
        </div>
      )}
    </div>
  )
}
