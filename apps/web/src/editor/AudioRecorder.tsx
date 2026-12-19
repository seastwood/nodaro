// The toolbar's record button: recording into the note, or picking a recording to add.
import { useEffect, useRef, useState } from 'react'
import { Popover } from '../components/Popover'
import { type Editor } from '@tiptap/react'
import { Users, Loader2, Mic, Paperclip, Square } from 'lucide-react'
import { insertFiles } from './nodes'
import { RecordingError, setRecordingTarget, startRecording, stopRecording, useRecorderSaving, useRecording } from '../lib/recorder'
import { meetingStart } from '../lib/meeting'
import { useStore } from '../lib/store'
import { takeQuickAction } from '../lib/appLinks'

export function AudioRecorder({ editor, noteId, onError }: { editor: Editor; noteId: string; onError: (msg: string) => void }) {
  const pickRef = useRef<HTMLInputElement>(null)
  const active = useRecording()
  const saving = useRecorderSaving()
  const mine = active?.noteId === noteId
  const [, tick] = useState(0)
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [active])
  // a recording started in this note goes in at the cursor while the note is open
  useEffect(() => {
    setRecordingTarget(noteId, (attrs) => editor.chain().focus().insertContent([{ type: 'audio', attrs }, { type: 'paragraph' }]).run())
    return () => setRecordingTarget(noteId, null)
  }, [editor, noteId])

  const micBtn = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  const start = async (opts: { meeting?: boolean } = {}) => {
    if (active) return onError('Another recording is running – stop it first.')
    try {
      await startRecording(noteId, opts)
    } catch (e) {
      const err = e as RecordingError
      if (err.code === 'insecure')
        onError(
          `Recording needs a secure (https) connection, and this page is ${location.protocol}//${location.host}. ` +
            'Set up HTTPS for your server (see “Reaching the server from your phone” in the README) or use the iOS app. ' +
            'For now you can attach a recording, e.g. from Voice Memos.',
        )
      else if (err.code === 'unsupported') onError('This browser can’t record audio. Pick an existing recording instead.')
      else if (err.code === 'denied') onError('Microphone access was denied. Allow it in your browser or iOS settings to record audio.')
      else onError(err.message)
      if (err.code === 'insecure' || err.code === 'unsupported') pickRef.current?.click()
    }
  }

  // opened by "Record" in the widget / Siri: start straight away
  const startRef = useRef(start)
  startRef.current = start
  // (once this has stayed on screen a moment: a new note's editor can be
  // set up twice while it loads, and the first one mustn't take the mic)
  useEffect(() => {
    const t = setTimeout(() => {
      if (takeQuickAction(noteId, 'record')) void startRef.current()
      else if (takeQuickAction(noteId, 'meeting')) void startRef.current({ meeting: true })
    }, 400)
    return () => clearTimeout(t)
  }, [noteId])
  // a new meeting's setup said Start
  const meetingNow = useStore(meetingStart, (m) => m.noteId === noteId)
  useEffect(() => {
    if (!meetingNow) return
    meetingStart.set({ noteId: null })
    void startRef.current({ meeting: true })
  }, [meetingNow])

  const picker = (
    <input
      ref={pickRef}
      type="file"
      accept="audio/*"
      hidden
      onChange={(e) => {
        const files = Array.from(e.target.files ?? [])
        e.target.value = ''
        if (files.length) void insertFiles(editor, files)
      }}
    />
  )

  if (mine) {
    const secs = Math.max(0, Math.floor((Date.now() - active.startedAt) / 1000))
    return (
      <button className="tb recording" onClick={() => void stopRecording()} aria-label={active.meeting ? 'Stop the meeting recording' : 'Stop recording'}>
        <Square size={16} /> {active.meeting && <Users size={14} />} {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}
      </button>
    )
  }
  if (saving)
    return (
      <button className="tb" disabled aria-label="Saving the recording">
        <Loader2 size={18} className="spin" />
      </button>
    )
  return (
    <>
      <button ref={micBtn} className={`tb${choosing ? ' on' : ''}`} onClick={() => setChoosing(!choosing)} aria-label="Record" title="Record audio or a meeting">
        <Mic size={20} />
      </button>
      {choosing && (
        <Popover anchorRef={micBtn} onClose={() => setChoosing(false)}>
          <button onClick={() => (setChoosing(false), void start())}>
            <Mic size={16} /> Record audio
          </button>
          <button onClick={() => (setChoosing(false), void start({ meeting: true }))}>
            <Users size={16} />
            <span>
              Record a meeting
              <span className="menu-sub">When you stop: the transcript, a summary, decisions and action items</span>
            </span>
          </button>
          <div className="menu-sep" />
          <button onClick={() => (setChoosing(false), pickRef.current?.click())}>
            <Paperclip size={16} /> Add a recording from a file…
          </button>
        </Popover>
      )}
      {picker}
    </>
  )
}
