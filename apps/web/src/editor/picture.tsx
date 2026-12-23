import { useContext, useEffect, useRef, useState } from 'react'
import { Node, mergeAttributes, type Editor } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { Brush, ImagePlus, Loader2, X } from 'lucide-react'
import { getNotes, newId } from '@nodaro/core'
import { api } from '../lib/api'
import { addAttachment, flushUploads } from '../lib/attachments'
import { cancelJob, isFinished, trackJob, useJobs, watchingJob } from '../lib/jobs'
import { workspaceDoc } from '../lib/workspace'
import { NoteContext } from '../drawing/DrawingNode'
import { tap } from './nodes'
import { deleteBlockAt } from './removeBlock'

/**
 * A picture to make (server: pictures.ts, pictureApi.ts)
 * =======================================================
 *
 * Describe it, and an image model (Google Gemini, OpenAI…) on the server makes
 * it. This block is only there until then: the server puts the picture in its
 * place, an ordinary one (imageNode.tsx). If it fails, the description stays
 * here to change and try again.
 */

const MAX_REFS = 4
const SHAPES = [
  ['square', 'Square'],
  ['landscape', 'Landscape'],
  ['portrait', 'Portrait'],
  ['wide', 'Wide'],
] as const

interface Maker {
  name: string
  model: string
  to: string
  usd: number
}

const about = (usd: number) => (usd < 0.995 ? `${Math.max(1, Math.round(usd * 100))}¢` : `$${usd.toFixed(2)}`)
/** Where the description goes and what it costs, before it's sent. */
function whereItGoes([first, ...rest]: Maker[]): string {
  const others = [...new Set(rest.map((m) => m.to))].filter((to) => to !== first.to)
  return `Your description${others.length ? ` goes to ${first.to} (to ${others.join(' or ')} if that fails)` : ` goes to ${first.to}`}${first.usd ? `, about ${about(first.usd)} a picture` : ''}.`
}

export const PictureNode = Node.create({
  name: 'picture',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      pictureId: { default: null },
      /** what it should show */
      asked: { default: '' },
      shape: { default: 'square' },
      status: { default: '' },
      /** the job making it */
      job: { default: '' },
      error: { default: '' },
    }
  },
  // a copy is a picture of its own, not yet asked for (the job stays with the original)
  parseHTML() {
    return [
      {
        tag: 'div[data-picture]',
        getAttrs: (el) => {
          const d = (el as HTMLElement).dataset
          return { pictureId: newId(), asked: d.asked ?? '', shape: d.shape ?? 'square', status: '', job: '', error: '' }
        },
      },
    ]
  },
  renderHTML({ HTMLAttributes: h }) {
    return ['div', mergeAttributes({ 'data-picture': h.pictureId, 'data-asked': h.asked, 'data-shape': h.shape })]
  },
  addNodeView() {
    return ReactNodeViewRenderer(PictureView, {
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('button, input, textarea, select')),
    })
  },
})

/** the one just added here: its box takes the cursor */
let justAdded = ''

/** A new picture where the cursor is: describe it to make it. */
export function insertPicture(editor: Editor) {
  const pictureId = newId()
  justAdded = pictureId
  editor
    .chain()
    .focus()
    .insertContent([{ type: 'picture', attrs: { pictureId } }, { type: 'paragraph' }])
    .run()
}

function PictureView({ node, updateAttributes, editor, getPos }: ReactNodeViewProps) {
  const ctx = useContext(NoteContext)
  const a = node.attrs as { pictureId: string; asked: string; shape: string; status: string; job: string; error: string }
  const editable = editor.isEditable
  // an encrypted note: the server can't read it, or put a picture in it
  const encrypted = Boolean(ctx?.noteId && getNotes(workspaceDoc).get(ctx.noteId)?.get('sealedMeta'))
  const job = useJobs((s) => (a.job ? (s.jobs.find((j) => j.id === a.job) ?? null) : null))
  const loaded = useJobs((s) => s.loaded)
  const [makers, setMakers] = useState<Maker[] | null>(null)
  const [makersError, setMakersError] = useState('')
  const [text, setText] = useState(a.asked)
  const [refs, setRefs] = useState<{ id: string; url: string }[]>([])
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  const loadMakers = () =>
    api<{ makers: Maker[] }>('GET', '/api/pictures/makers').then(
      (r) => (setMakers(r.makers), setMakersError('')),
      (e: Error) => setMakersError(e.message),
    )
  useEffect(() => {
    if (!editable || encrypted) return
    void loadMakers()
    // an agent added in Settings meanwhile
    const again = () => void loadMakers()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [editable, encrypted])
  useEffect(() => {
    if (justAdded !== a.pictureId) return
    justAdded = ''
    const t = setTimeout(() => box.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [a.pictureId])
  // changed on another device, or asked for by an AI app
  useEffect(() => {
    if (document.activeElement !== box.current) setText(a.asked)
  }, [a.asked])
  const urls = useRef<string[]>([])
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), [])

  // the job says how it's going; a job the list no longer has isn't running
  const active = job ? !isFinished(job) : a.status === 'working' && !loaded
  const working = sending || active
  const failed = !working && (job?.status === 'cancelled' ? 'Cancelled.' : job?.status === 'failed' ? (job.error ?? a.error) : a.status === 'error' ? a.error : a.status === 'working' && loaded ? 'It didn’t finish.' : '')
  // shown here as it goes: no toast about it too
  useEffect(() => {
    if (!a.job) return
    watchingJob(a.job, true)
    return () => watchingJob(a.job, false)
  }, [a.job])

  const addRefs = async (files: File[]) => {
    const pics = files.filter((f) => f.type.startsWith('image/')).slice(0, MAX_REFS - refs.length)
    const added = await Promise.all(
      pics.map(async (f) => {
        const url = URL.createObjectURL(f)
        urls.current.push(url)
        return { id: await addAttachment(f, f.name), url }
      }),
    )
    setRefs((r) => [...r, ...added].slice(0, MAX_REFS))
  }
  const keepText = () => {
    if (editable && text.trim() !== a.asked) updateAttributes({ asked: text.trim() })
  }
  const send = async () => {
    const request = text.trim()
    if (!request || working || !ctx?.noteId || !makers?.length) return
    setErr('')
    setSending(true)
    updateAttributes({ asked: request, status: '', error: '' })
    try {
      // the pictures on the server before the job looks for them
      if (refs.length) await flushUploads()
      const r = await api<{ jobId: string }>('POST', '/api/pictures/make', { noteId: ctx.noteId, pictureId: a.pictureId, request, shape: a.shape, refs: refs.map((x) => x.id) })
      trackJob(r.jobId)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setSending(false)
    }
  }
  const remove = () => {
    const pos = getPos()
    if (pos === undefined) return
    if (job && !isFinished(job)) void cancelJob(job.id).catch(() => {})
    editor.view.dispatch(deleteBlockAt(editor.state.tr, pos))
  }

  return (
    <NodeViewWrapper className="model3d-block" data-drag-handle="">
      <div className="model3d-card picture-card">
        <div className="model3d-head">
          <Brush size={18} />
          <span className="picture-name">Make a picture</span>
          {working && (
            <span className="model3d-status">
              <Loader2 size={14} className="spin" /> {job?.status === 'queued' ? 'Waiting its turn…' : job?.status === 'paused' ? 'Paused' : 'Making it…'}
            </span>
          )}
          {editable && (
            <button className="icon" {...tap(remove)} aria-label="Remove this" title="Remove this">
              <X size={16} />
            </button>
          )}
        </div>
        {working || !editable || encrypted ? (
          a.asked && <p className="model3d-asked">“{a.asked}”</p>
        ) : (
          <textarea
            ref={box}
            className="picture-text"
            rows={3}
            maxLength={4000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={keepText}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void send()
              }
            }}
            onPaste={(e) => {
              const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
              if (!files.length) return
              e.preventDefault()
              void addRefs(files)
            }}
            placeholder="Describe the picture: what’s in it, the style, the colours, any words. “A watercolour of a red fox in snow”"
            aria-label="What the picture should show"
          />
        )}
        {encrypted && <p className="model3d-hint">Pictures can’t be made in an encrypted folder: the server can’t read or change its notes.</p>}
        {(err || failed) && <p className="model3d-error">❌ {err || failed}</p>}
        {editable && !encrypted && refs.length > 0 && !working && (
          <div className="model3d-refs">
            {refs.map((r) => (
              <span key={r.id} className="model3d-ref-pick">
                <img className="model3d-ref" src={r.url} alt="Picture to go by" />
                <button type="button" aria-label="Remove this picture" {...tap(() => setRefs((all) => all.filter((x) => x.id !== r.id)))}>
                  <X size={12} />
                </button>
              </span>
            ))}
            <small>Say what to do with {refs.length > 1 ? 'them' : 'it'}: “the same scene at night”, “in this style”.</small>
          </div>
        )}
        {editable && !encrypted && working && job && (
          <div className="picture-row">
            <button {...tap(() => void cancelJob(job.id).catch((e: Error) => setErr(e.message)))}>Cancel</button>
          </div>
        )}
        {editable && !encrypted && !working && (
          <>
            <input
              ref={picker}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                void addRefs([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
            <div className="picture-row">
              <select value={a.shape} onChange={(e) => updateAttributes({ shape: e.target.value })} aria-label="Shape">
                {SHAPES.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
              <button {...tap(() => picker.current?.click())} disabled={refs.length >= MAX_REFS} title="Add a picture to change or go by">
                <ImagePlus size={15} /> Add a picture
              </button>
              <button className="picture-go" {...tap(() => void send())} disabled={!text.trim() || !makers?.length}>
                <Brush size={15} /> {failed ? 'Try again' : 'Make it'}
              </button>
            </div>
            {makers?.length === 0 && (
              <p className="model3d-hint">
                No AI makes pictures yet.{' '}
                <button className="link" {...tap(() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'ai' })))}>
                  Add Google Gemini or OpenAI
                </button>
              </p>
            )}
            {makers && makers.length > 0 && <p className="model3d-hint">{whereItGoes(makers)}</p>}
            {makersError && <p className="model3d-hint">{makersError}</p>}
          </>
        )}
      </div>
    </NodeViewWrapper>
  )
}
