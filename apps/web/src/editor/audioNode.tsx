// A recording in a note: its player, transcript, speakers and meeting notes (see nodes.tsx).
import { errorText, isFinished, redoJob, useJobs } from '../lib/jobs'
import { meetingNotesFor, setPeopleCount } from '../lib/meeting'
import { Popover } from '../components/Popover'
import { showToast } from '../lib/toast'
import { isSyncConfigured } from '../lib/settings'
import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, useEditorState, type ReactNodeViewProps } from '@tiptap/react'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, Check, Copy, Eye, Loader2, Mic, MoreHorizontal, Pencil, PenLine, RotateCcw, Scissors, Share, SpellCheck, TextQuote, Trash2, Users, X } from 'lucide-react'
import { copyBlock } from './blockClipboard'
import { transcribeAudio } from '../lib/ai'
import { attendeeCount, attendeeNames, getContent, noteGroup, getTranscripts, noteToMarkdown, parseSpeakerNames, parseSpeakers, speakerName, speakerNamesKey, speakersKey, type Stroke } from '@nodaro/core'
import * as Y from 'yjs'
import { workspaceDoc } from '../lib/workspace'
import { FollowAlong } from './FollowAlong'
import { WordFix } from './WordFix'
import { voicesApi } from '../lib/agents'
import { DockedPlayer } from './DockedPlayer'
import { hasLinkedInk, registerPlayer, replay, startReplay, stopReplay, useReplay } from '../lib/replay'
import { NoteContext } from '../drawing/DrawingNode'
import { shareFile } from '../lib/files'
import { findKey } from './find'
import { useCopied, copyText, useAttachmentUrl, useAttachmentText, tap } from './nodeCommon'

/** Is there writing in this note from while the recording was made? */
function useLinkedInk(startedAt: number | null, endedAt: number | null): boolean {
  const ctx = useContext(NoteContext)
  const [linked, setLinked] = useState(false)
  useEffect(() => {
    if (!ctx || !startedAt || !endedAt) return setLinked(false)
    const check = () => {
      for (const key of ctx.doc.share.keys()) {
        if (key.startsWith('ink:') && hasLinkedInk(ctx.doc.getArray<Stroke>(key).toArray(), startedAt, endedAt)) return setLinked(true)
      }
      setLinked(false)
    }
    check()
    ctx.doc.on('afterTransaction', check)
    return () => ctx.doc.off('afterTransaction', check)
  }, [ctx, startedAt, endedAt])
  return linked
}

/** Keep the replay's playhead in step with the audio while it plays. */
function setPlayhead(el: HTMLAudioElement) {
  const r = replay.get()
  if (r.attachmentId) replay.set({ playhead: r.startedAt + el.currentTime * 1000 })
}
function followPlayhead(el: HTMLAudioElement) {
  const step = () => {
    if (!replay.get().attachmentId) return
    setPlayhead(el)
    if (!el.paused && !el.ended) requestAnimationFrame(step)
  }
  step()
}

/**
 * Name a voice in a recording's transcript: one of the note's attendees, or any name. The names
 * are kept in the note (every device shows them) and the meeting notes use them when redone.
 */
function SpeakerNamer({
  speaker,
  anchor,
  names,
  doc,
  noteId,
  attachmentId,
  onClose,
}: {
  speaker: number
  noteId: string
  anchor: HTMLElement
  names: Record<number, string>
  doc: Y.Doc
  attachmentId: string
  onClose: () => void
}) {
  const ref = useRef<HTMLElement | null>(anchor)
  ref.current = anchor
  // the attendees, and people whose voices are known from other recordings
  const known = useKnownVoices(noteId)
  const attendees = useMemo(() => [...new Set([...attendeeNames(noteToMarkdown(doc)), ...known])], [doc, known])
  const set = (name: string | null) => {
    const next: Record<number, string> = { ...names }
    if (name?.trim()) next[speaker] = name.trim()
    else delete next[speaker]
    getTranscripts(doc).set(speakerNamesKey(attachmentId), JSON.stringify(next))
    // a new name is a voice the server learns: offered next time too
    const group = noteGroup(workspaceDoc, noteId)
    const known = knownVoiceNames.get(group)
    if (name?.trim() && known && !known.includes(name.trim())) knownVoiceNames.set(group, [...known, name.trim()])
    onClose()
  }
  const taken = new Set(Object.entries(names).filter(([k]) => Number(k) !== speaker).map(([, v]) => v))
  return (
    <Popover anchorRef={ref} onClose={onClose}>
      <div className="menu-label">Who is {speakerName(names, speaker)}?</div>
      {attendees.map((n) => (
        <button key={n} className={names[speaker] === n ? 'checked' : ''} onClick={() => set(n)}>
          <Users size={16} /> {n}
          {taken.has(n) && <span className="muted"> (another voice too)</span>}
        </button>
      ))}
      {attendees.length > 0 && <div className="menu-sep" />}
      <button onClick={() => set(window.prompt(`Name ${speakerName(names, speaker)}`, names[speaker] ?? '') ?? names[speaker] ?? null)}>
        <Pencil size={16} /> Type a name…
      </button>
      {names[speaker] && (
        <button onClick={() => set(null)}>
          <X size={16} /> Clear the name
        </button>
      )}
    </Popover>
  )
}

/**
 * Names of the people whose voices are known in this note's group – its top-level folder (fetched
 * once a session per group; added to on naming). A work folder's people aren't offered in another.
 */
const knownVoiceNames = new Map<string, string[]>()
function useKnownVoices(noteId: string): string[] {
  const group = noteGroup(workspaceDoc, noteId)
  const [names, setNames] = useState<string[]>(knownVoiceNames.get(group) ?? [])
  useEffect(() => {
    if (knownVoiceNames.has(group) || !isSyncConfigured()) return
    void voicesApi
      .list(noteId)
      .then((r) => {
        const list = r.voices.map((v) => v.name)
        knownVoiceNames.set(group, list)
        setNames(list)
      })
      .catch(() => {})
  }, [group, noteId])
  return names
}

/** The meeting notes last written from a recording (to redo in place). */
function useMeetingJob(noteId: string | undefined, attachmentId: string) {
  return useJobs((s) =>
    s.jobs
      .filter((j) => j.kind === 'meeting' && j.noteId === noteId && j.input?.attachmentId === attachmentId && !j.replacedBy && j.status !== 'cancelled')
      .sort((a, b) => b.createdAt - a.createdAt)[0],
  )
}

/**
 * A recording's ⋯ menu: what can be done with it – meeting notes (written, redone, redone from a
 * fresh transcript), its transcript, the file itself, and moving or removing it. Not every
 * recording is a meeting: the meeting items are there for any, the rest work the same.
 */
function AudioMenu({
  editor,
  getPos,
  doc,
  noteId,
  attachmentId,
  name,
  transcript,
  onShowTranscript,
  onTranscribe,
  onFixWord,
  busy,
}: {
  editor: Editor
  getPos: () => number | undefined
  doc: Y.Doc
  noteId: string
  attachmentId: string
  name: string
  transcript: string | null
  onShowTranscript: () => void
  onTranscribe: () => void
  /** fix a word the speech-to-text misheard */
  onFixWord: () => void
  busy: boolean
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  // the meeting notes last written from this recording (to redo in place)
  const meeting = useMeetingJob(noteId, attachmentId)
  const running = meeting && !isFinished(meeting)
  // notes an AI wrote into this note by a job no longer in the list (it holds the latest 150):
  // likely this recording's meeting notes – a redo replaces them (the server finds which)
  const listed = useJobs((s) => s.jobs)
  const earlier = useMemo(() => {
    if (!open || meeting) return false
    const ids = new Set(listed.map((j) => j.id))
    let found = false
    const walk = (el: Y.XmlElement | Y.XmlFragment) => {
      for (const c of el.toArray()) {
        if (found || !(c instanceof Y.XmlElement)) continue
        const job = c.getAttribute('job')
        if (typeof job === 'string' && job && !ids.has(job)) found = true
        else walk(c)
      }
    }
    walk(getContent(doc))
    return found
  }, [open, meeting, listed, doc])
  const editable = editor.isEditable
  const act = (f: () => unknown) => () => {
    setOpen(false)
    void Promise.resolve(f()).catch((e) => showToast(errorText(e) ?? 'Couldn’t do that.'))
  }
  const redo = (fresh: boolean) => async () => {
    if (!meeting) return meetingNotesFor(noteId, attachmentId, { fresh, redo: true })
    await redoJob(meeting.id, undefined, fresh)
    showToast(fresh ? 'Reading the recording again, then rewriting the meeting notes (see Jobs)' : 'Rewriting the meeting notes – what you changed in them stays (see Jobs)')
  }
  // how many people spoke (on the note's Attendees line): the voices told apart again with it
  const peopleCount = async () => {
    const now = attendeeCount(noteToMarkdown(doc))
    const answer = window.prompt('How many people spoke in this recording?', now ? String(now) : '')
    if (answer === null) return
    const n = Math.round(Number(answer.trim()))
    if (!Number.isFinite(n) || n < 1 || n > 30) return showToast('A number from 1 to 30, please')
    setPeopleCount(doc, n)
    if (!running && (meeting || earlier)) {
      if (meeting) await redoJob(meeting.id, undefined, false)
      else await meetingNotesFor(noteId, attachmentId, { redo: true })
      showToast(`Telling ${n} voices apart, then rewriting the meeting notes (see Jobs)`)
    } else showToast(`Saved: ${n} people – used when the meeting notes are written`)
  }
  const rename = () => {
    const next = window.prompt('Name this recording', name)?.trim()
    const pos = getPos()
    if (!next || next === name || typeof pos !== 'number') return
    editor.chain().command(({ tr }) => (tr.setNodeAttribute(pos, 'name', next), true)).run()
  }
  const remove = () => {
    const pos = getPos()
    if (typeof pos !== 'number' || !window.confirm(`Remove “${name}” from this note?`)) return
    const node = editor.state.doc.nodeAt(pos)
    if (node) editor.chain().deleteRange({ from: pos, to: pos + node.nodeSize }).run()
  }
  const insert = () => {
    const pos = getPos()
    const node = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null
    if (!transcript || !node || typeof pos !== 'number') return
    editor
      .chain()
      .insertContentAt(
        pos + node.nodeSize,
        transcript.split(/\n+/).filter(Boolean).map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })),
      )
      .run()
  }
  return (
    <>
      <button
        ref={anchor}
        className={`block-copy${open ? ' open' : ''}`}
        {...tap(() => setOpen(!open))}
        title="More for this recording"
        aria-label="More for this recording"
        aria-expanded={open}
      >
        <MoreHorizontal size={15} />
      </button>
      {open && (
        <Popover anchorRef={anchor} align="right" onClose={() => setOpen(false)}>
          <div className="menu-label">{name}</div>
          {isSyncConfigured() &&
            (running ? (
              <button disabled>
                <Loader2 size={16} className="spin" /> Writing meeting notes…
              </button>
            ) : meeting || earlier ? (
              <>
                <button onClick={act(redo(false))}>
                  <RotateCcw size={16} /> Redo meeting notes
                </button>
                <button onClick={act(redo(true))}>
                  <AudioLines size={16} /> Redo from a fresh transcript
                </button>
              </>
            ) : (
              <button onClick={act(() => meetingNotesFor(noteId, attachmentId))}>
                <Users size={16} /> Write meeting notes
              </button>
            ))}
          {editable && (
            <button onClick={act(onTranscribe)} disabled={busy}>
              <AudioLines size={16} /> Transcribe again
            </button>
          )}
          {transcript && (
            <>
              <div className="menu-sep" />
              <button onClick={act(onShowTranscript)}>
                <Eye size={16} /> Show transcript
              </button>
              <button onClick={act(() => copyText(transcript).then(() => showToast('Transcript copied')))}>
                <Copy size={16} /> Copy transcript
              </button>
              {editable && (
                <button onClick={act(insert)}>
                  <TextQuote size={16} /> Insert transcript into note
                </button>
              )}
              {editable && isSyncConfigured() && (
                <button onClick={act(peopleCount)}>
                  <Users size={16} /> How many people spoke…
                </button>
              )}
              {editable && isSyncConfigured() && (
                <button onClick={act(onFixWord)}>
                  <SpellCheck size={16} /> Fix a misheard word…
                </button>
              )}
            </>
          )}
          <div className="menu-sep" />
          <button onClick={act(() => shareFile(attachmentId, name.includes('.') ? name : `${name}.m4a`))}>
            <Share size={16} /> Save or share the audio
          </button>
          {editable && (
            <>
              <button onClick={act(rename)}>
                <Pencil size={16} /> Rename…
              </button>
              <button onClick={act(() => copyBlock(editor, getPos(), doc, true))}>
                <Scissors size={16} /> Cut – to move to another note
              </button>
              <div className="menu-sep" />
              <button className="danger" onClick={act(remove)}>
                <Trash2 size={16} /> Remove from note
              </button>
            </>
          )}
        </Popover>
      )}
    </>
  )
}

function AudioView({ node, editor, getPos }: ReactNodeViewProps) {
  const ctx = useContext(NoteContext)
  const { url, missing } = useAttachmentUrl(node.attrs.attachmentId)
  const startedAt = node.attrs.startedAt as number | null
  const endedAt = node.attrs.endedAt as number | null
  const linked = useLinkedInk(startedAt, endedAt)
  const replaying = useReplay((r) => r.attachmentId === node.attrs.attachmentId)
  // leaving the note ends replay mode
  useEffect(() => () => {
    if (replay.get().attachmentId === node.attrs.attachmentId) stopReplay()
  }, [node.attrs.attachmentId])
  const transcript = useAttachmentText(node.attrs.attachmentId)
  // who transcribed it: the server's speech-to-text (Whisper…) or Apple's on the phone
  const heardBy = useAttachmentText(node.attrs.attachmentId, `by:att:${node.attrs.attachmentId}`)
  // when each word is said (Whisper): the transcript follows along as it plays
  const timing = useAttachmentText(node.attrs.attachmentId, `timing:att:${node.attrs.attachmentId}`)
  // who spoke when, and the names you gave the voices
  const speakerText = useAttachmentText(node.attrs.attachmentId, speakersKey(node.attrs.attachmentId))
  const namesText = useAttachmentText(node.attrs.attachmentId, speakerNamesKey(node.attrs.attachmentId))
  const speakers = useMemo(() => parseSpeakers(speakerText), [speakerText])
  const names = useMemo(() => parseSpeakerNames(namesText), [namesText])
  const [naming, setNaming] = useState<{ speaker: number; anchor: HTMLElement } | null>(null)
  // fixing a misheard word: what was selected in the transcript when you asked, to start from
  const [fixing, setFixing] = useState<string | null>(null)
  const selectedInTranscript = useRef('')
  useEffect(() => {
    const onSelect = () => {
      const sel = window.getSelection()
      const box = sel?.anchorNode?.parentElement?.closest('.audio-transcript')
      if (box && box.closest('[data-attachment-id]')?.getAttribute('data-attachment-id') === node.attrs.attachmentId) {
        const t = sel!.toString().trim()
        if (t && t.length <= 60) selectedInTranscript.current = t
      }
    }
    document.addEventListener('selectionchange', onSelect)
    return () => document.removeEventListener('selectionchange', onSelect)
  }, [node.attrs.attachmentId])
  const meetingJob = useMeetingJob(ctx?.noteId, node.attrs.attachmentId)
  const playerRef = useRef<HTMLAudioElement | null>(null)
  const player = useCallback(() => playerRef.current, [])
  const [audioEl, setAudioEl] = useState<HTMLAudioElement | null>(null)
  const attachmentId = node.attrs.attachmentId as string
  const audioRef = useCallback(
    (el: HTMLAudioElement | null) => {
      playerRef.current = el
      registerPlayer(attachmentId, el)
      setAudioEl(el)
    },
    [attachmentId],
  )
  // Find landed in the transcript: its match in view inside the transcript's own scroll area
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const flash = (msg: string) => {
    setCopied(msg)
    setTimeout(() => setCopied(null), 1500)
  }
  // Find (⌘F) landed on this recording because its transcript matches: show the transcript
  const findHere = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const f = e ? findKey.getState(e.state) : undefined
      const m = f?.matches[f.current]
      return Boolean(m?.block && m.from === getPos())
    },
  })
  useEffect(() => {
    if (findHere) setOpen(true)
  }, [findHere])
  const findQuery = useEditorState({ editor, selector: ({ editor: e }) => (e ? (findKey.getState(e.state)?.query ?? '') : '') })
  const [error, setError] = useState<string | null>(null)
  const transcribe = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if (!ctx) return
      // the recording's own transcript, replaced (and shown)
      await transcribeAudio(ctx.noteId, node.attrs.attachmentId, ctx.doc)
      setOpen(true)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <NodeViewWrapper className="audio-block" data-drag-handle="" data-attachment-id={node.attrs.attachmentId}>
      <div className="audio-head">
        <Mic size={16} /> <span>{node.attrs.name || 'Recording'}</span>
        {editor.isEditable && (
          <button className="audio-transcribe" {...tap(() => void transcribe())} disabled={busy} title="Transcribe this recording again – its transcript is replaced">
            {busy ? <Loader2 size={15} className="spin" /> : <AudioLines size={15} />} {busy ? 'Transcribing…' : 'Transcribe'}
          </button>
        )}
        {editor.isEditable && ctx && <RecordingCopyButton editor={editor} getPos={getPos} doc={ctx.doc} />}
        {ctx && (
          <AudioMenu
            editor={editor}
            getPos={getPos}
            doc={ctx.doc}
            noteId={ctx.noteId}
            attachmentId={attachmentId}
            name={node.attrs.name || 'Recording'}
            transcript={transcript}
            onShowTranscript={() => setOpen(true)}
            onTranscribe={() => void transcribe()}
            onFixWord={() => {
              setOpen(true)
              setFixing(selectedInTranscript.current)
              selectedInTranscript.current = ''
            }}
            busy={busy}
          />
        )}
      </div>
      {error && (
        <div className="drawing-error" role="alert">
          {error}{' '}
          <button className="link" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}
      {url ? (
        <audio
          ref={audioRef}
          controls
          src={url}
          preload="metadata"
          onPlay={(e) => {
            if (replaying) followPlayhead(e.currentTarget)
            // a transcript that follows along: shown as it plays
            if (timing && transcript) setOpen(true)
          }}
          onSeeked={(e) => replaying && setPlayhead(e.currentTarget)}
        />
      ) : (
        <div className="attachment-placeholder">{missing ? 'Audio will appear when synced' : '…'}</div>
      )}
      {linked && url && (
        <div className={`replay-bar${replaying ? ' on' : ''}`}>
          <button
            className="audio-transcribe"
            {...tap(() => (replaying ? stopReplay() : startReplay(node.attrs.attachmentId, startedAt!, endedAt!)))}
            title="Tap your writing to hear what was being said when you wrote it"
          >
            <PenLine size={15} /> {replaying ? 'Done replaying' : 'Replay with writing'}
          </button>
          {replaying && <span className="hint">Tap any writing to hear what was said as you wrote it. Writing still to come is faded.</span>}
        </div>
      )}
      {transcript && (
        <button className="link" onClick={() => setOpen(!open)}>
          {open ? 'Hide transcript' : 'Show transcript'}
        </button>
      )}
      {open && transcript && (
        <>
          {heardBy && <div className="audio-transcript-by">Transcribed by {heardBy}</div>}
          {speakers && timing && (
            <div className="audio-transcript-by">
              {new Set(speakers.map((x) => x.speaker)).size} voices · tap a speaker to name them
              {Object.keys(names).length > 0 && meetingJob && isFinished(meetingJob) && (
                <>
                  {' · '}
                  <button
                    className="link"
                    onClick={() =>
                      void redoJob(meetingJob.id).then(() => showToast('Rewriting the meeting notes with the names – what you changed in them stays (see Jobs)'))
                    }
                  >
                    Redo the notes with the names
                  </button>
                </>
              )}
            </div>
          )}
          {naming && ctx && (
            <SpeakerNamer
              speaker={naming.speaker}
              anchor={naming.anchor}
              names={names}
              doc={ctx.doc}
              noteId={ctx.noteId}
              attachmentId={node.attrs.attachmentId}
              onClose={() => setNaming(null)}
            />
          )}
          {fixing !== null && <WordFix attachmentId={attachmentId} selected={fixing} onClose={() => setFixing(null)} />}
          <FollowAlong
            text={transcript}
            timing={timing}
            player={player}
            speakers={speakers}
            names={names}
            onSpeaker={(speaker, anchor) => setNaming({ speaker, anchor })}
            query={findQuery}
          />
          <div className="audio-transcript-actions">
            <button {...tap(() => void copyText(transcript).then(() => flash('Copied')))}>
              <Copy size={14} /> {copied ?? 'Copy'}
            </button>
            {editor.isEditable && (
              <button
                {...tap(() => {
                  const pos = getPos()
                  if (typeof pos !== 'number') return
                  editor
                    .chain()
                    .focus()
                    .insertContentAt(
                      pos + node.nodeSize,
                      transcript.split(/\n+/).filter(Boolean).map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })),
                    )
                    .run()
                })}
              >
                <TextQuote size={14} /> Insert into note
              </button>
            )}
          </div>
        </>
      )}
      <DockedPlayer audio={audioEl} anchor={audioEl} name={node.attrs.name || 'Recording'} />
    </NodeViewWrapper>
  )
}

export const AudioNode = Node.create({
  name: 'audio',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    // startedAt / endedAt: when it was recorded here (ms), to link it to the writing done meanwhile
    return { attachmentId: { default: null }, name: { default: '' }, startedAt: { default: null }, endedAt: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'audio[data-attachment-id]', getAttrs: (el) => ({ attachmentId: (el as HTMLElement).dataset.attachmentId }) }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['audio', mergeAttributes({ 'data-attachment-id': HTMLAttributes.attachmentId })]
  },
  addNodeView() {
    return ReactNodeViewRenderer(AudioView, {
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('button, audio, .audio-transcript')),
    })
  },
})

function RecordingCopyButton({ editor, getPos, doc }: { editor: Editor; getPos: () => number | undefined; doc: Y.Doc }) {
  const [copied, copy] = useCopied(() => copyBlock(editor, getPos(), doc))
  return (
    <button className="block-copy" {...tap(copy)} title="Copy this recording (paste it in any note)" aria-label={copied ? 'Copied' : 'Copy recording'}>
      {copied ? <Check size={15} /> : <Copy size={15} />}
    </button>
  )
}
