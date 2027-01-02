import { useEffect, useRef, useState } from 'react'
import { Clapperboard, Download, Film, Loader2, Lock, Pencil, X } from 'lucide-react'
import { SCENE_SECONDS, getNotes, noteReadOnly, readNote, folderRules, videoOf, type NoteData, type VideoShape, type VideoSize } from '@nodaro/core'
import { copyText } from '../editor/nodeCommon'
import { VideoPlayer } from '../editor/VideoPlayer'
import { attachmentUrl } from '../lib/attachments'
import { saveBlob } from '../lib/files'
import { useFolderAccess } from '../lib/folderLock'
import { cancelJob, trackJob, useJobs, watchingJob } from '../lib/jobs'
import { topLayer } from '../lib/layers'
import { useReadingOrder } from '../lib/readOrder'
import { closeVideo, length, money, priceOf, setVideoLook, toMake, videosApi, working, type JobState, type Scene, type Scenes } from '../lib/videos'
import { useWorkspace, workspaceDoc } from '../lib/workspace'

const SIZES: [VideoSize, string][] = [
  ['360p', 'Draft, 360p'],
  ['720p', 'Normal, 720p'],
  ['1080p', 'Sharp, 1080p'],
]
const SHAPES: [VideoShape, string][] = [
  ['wide', 'Wide (16:9)'],
  ['tall', 'Tall (9:16)'],
]

/**
 * A folder's video, over the app: each note is a scene, in reading order. One scene is made (or made
 * again) at a time, with its price on the button; then the chosen versions are joined.
 */
export function VideoScenes({ folderId, onOpenNote }: { folderId: string; onOpenNote: (id: string) => void }) {
  const ws = useWorkspace()
  const access = useFolderAccess()
  const folder = ws.folders.find((f) => f.id === folderId && !f.trashedAt)
  const look = folder ? videoOf(folder) : null
  const entries = useReadingOrder(folderId)
  const [data, setData] = useState<Scenes | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = useRef<HTMLButtonElement>(null)
  const gone = !look || Boolean(access.lockedFolder(folderId))

  useEffect(() => {
    if (gone && ws.loaded) closeVideo()
  }, [gone, ws.loaded])

  // read again when a note changes (a scene may not match it any more), and when a video job does
  const round = useRef(0)
  const load = async () => {
    const mine = ++round.current
    try {
      const d = await videosApi.scenes(folderId)
      if (mine === round.current) setData(d)
    } catch (e) {
      if (mine === round.current) setError((e as Error).message)
    }
  }
  const notesNow = ws.notes.reduce((t, n) => Math.max(t, n.updatedAt), 0)
  const order = entries.map((e) => (e.kind === 'note' ? e.note.id : e.folder.id)).join()
  const jobsNow = useJobs((s) => s.jobs.flatMap((j) => (j.kind === 'scene' || j.kind === 'video' ? [`${j.id}:${j.status}:${j.progress ?? ''}`] : [])).join())
  useEffect(() => {
    // (what was typed has to reach the server first)
    const t = setTimeout(() => void load(), data ? 600 : 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId, notesNow, order, jobsNow])
  useEffect(() => {
    // an agent added in Settings meanwhile
    const again = () => void load()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId])

  useEffect(() => {
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !topLayer()?.matches('.video-scenes')) return
      e.stopPropagation()
      closeVideo()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  if (gone || !folder || !look) return null
  const agent = data?.agent ?? null
  const act = async (what: () => Promise<unknown>) => {
    setError('')
    setBusy(true)
    try {
      await what()
    } catch (e) {
      setError((e as Error).message)
    }
    await load()
    setBusy(false)
  }
  const makeOne = async (s: Scene) => {
    const { jobId } = await videosApi.make(s.noteId, { seconds: s.seconds, ...look, usd: priceOf(agent!.prices, look.size, s.seconds) })
    trackJob(jobId)
  }
  const scenes = data?.scenes ?? []
  const byNote = new Map(scenes.map((s) => [s.noteId, s]))
  const need = toMake(scenes)
  const needUsd = agent ? need.reduce((sum, s) => sum + priceOf(agent.prices, look.size, s.seconds), 0) : 0
  const makeAll = () =>
    act(async () => {
      if (!confirm(`Make ${need.length} scenes with ${agent!.name}, for about ${money(needUsd)} in all?`)) return
      // (one that's refused, e.g. at the spending limit, stops the rest)
      for (const s of need) await makeOne(s)
    })
  const ready = scenes.filter((s) => !s.skip && !s.closed && s.chosen)
  const without = scenes.filter((s) => !s.skip && (s.closed || !s.chosen)).length
  const rules = folderRules(ws.folders)
  const open = (id: string) => {
    closeVideo()
    onOpenNote(id)
  }

  return (
    <div className="video-scenes" role="dialog" aria-modal="true" aria-label={`Video: ${folder.name}`}>
      <header className="board-head">
        <Clapperboard size={20} aria-hidden />
        <h2>{folder.name}</h2>
        <button ref={close} className="icon" onClick={closeVideo} aria-label="Close">
          <X size={20} />
        </button>
      </header>
      <div className="vs-body">
        <div className="vs-page">
          <div className="vs-look">
            <label>
              Shape
              <select value={look.shape} onChange={(e) => setVideoLook(folderId, { shape: e.target.value as VideoShape })}>
                {SHAPES.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Quality
              <select value={look.size} onChange={(e) => setVideoLook(folderId, { size: e.target.value as VideoSize })}>
                {SIZES.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                    {agent ? `, about ${money(agent.prices[id] * 10)} for 10 seconds` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {data && !agent && (
            <p className="vs-hint">
              No AI makes videos yet.{' '}
              <button className="link" onClick={() => window.dispatchEvent(new CustomEvent('nodaro:settings', { detail: 'ai' }))}>
                Add Google Gemini for videos
              </button>
            </p>
          )}
          {agent && (
            <p className="vs-hint">
              Making a scene sends its note, the notes it links to and up to six of their pictures to {agent.to}. Link a note about a character or a place, and it looks the same in every scene.
              {agent.left !== null && ` ${money(agent.left)} of this month’s spending limit is left.`}
            </p>
          )}
          {error && (
            <p className="vs-error" role="alert">
              {error}
            </p>
          )}
          {!data && !error && <p className="vs-hint">Loading…</p>}
          {data && !entries.length && <p className="vs-hint">No notes here yet. Each note you add to “{folder.name}” is a scene.</p>}
          <ol className="vs-list">
            {entries.map((e) => {
              if (e.kind === 'folder')
                return (
                  <li key={e.folder.id} className="vs-part">
                    <small>{e.number}</small> {e.folder.name}
                    {e.closed && <Lock size={13} aria-label="Locked" />}
                  </li>
                )
              const s = byNote.get(e.note.id)
              return s && !s.closed ? (
                <SceneRow
                  key={e.note.id}
                  number={e.number}
                  note={e.note}
                  scene={s}
                  usd={agent && priceOf(agent.prices, look.size, s.seconds)}
                  busy={busy}
                  readOnly={noteReadOnly(e.note, rules).readOnly}
                  onMake={() => void act(() => makeOne(s))}
                  onChange={(patch) => void act(() => videosApi.scene(s.noteId, patch))}
                  onCancel={(id) => void act(() => cancelJob(id))}
                  onOpen={open}
                />
              ) : (
                data && (
                  <li key={e.note.id} className="vs-scene">
                    <div className="vs-title">
                      <small>{e.number}</small>
                      <h3>{e.note.title || 'Untitled'}</h3>
                    </div>
                    <p className="vs-hint">{s ? 'Left out: the server can’t use notes in a locked or encrypted folder.' : 'Not on the server yet.'}</p>
                  </li>
                )
              )
            })}
          </ol>
        </div>
      </div>
      {data && scenes.length > 0 && (
        <footer className="vs-foot">
          <Joined folderId={folderId} name={folder.name} data={data} />
          <div className="vs-actions">
            {agent && need.length > 1 && (
              <button disabled={busy} onClick={() => void makeAll()}>
                <Clapperboard size={16} aria-hidden /> Make the {need.length} new or changed scenes · about {money(needUsd)}
              </button>
            )}
            <button className="primary" disabled={busy || !ready.length || working(data.joining)} onClick={() => void act(async () => trackJob((await videosApi.join(folderId)).jobId))}>
              <Film size={16} aria-hidden /> {data.video ? 'Join them again' : 'Join the scenes'} · free
            </button>
          </div>
          {ready.length > 0 && without > 0 && (
            <small>
              {without} {without === 1 ? 'scene isn’t' : 'scenes aren’t'} made yet, and {without === 1 ? 'is' : 'are'} left out.
            </small>
          )}
        </footer>
      )}
    </div>
  )
}

/** How a job is going; its own "finished" message isn't needed while it's shown here. */
function Going({ job, onCancel }: { job: JobState; onCancel?: () => void }) {
  useEffect(() => {
    watchingJob(job.id, true)
    return () => watchingJob(job.id, false)
  }, [job.id])
  return (
    <span className="vs-going" role="status">
      <Loader2 size={14} className="spin" aria-hidden /> {job.status === 'queued' ? 'Waiting its turn…' : job.status === 'paused' ? 'Paused (see Jobs)' : (job.progress ?? 'Making it…')}
      {onCancel && (
        <button className="link" onClick={onCancel}>
          Cancel
        </button>
      )}
    </span>
  )
}

function SceneRow(p: {
  number: string
  note: NoteData
  scene: Scene
  /** what making it costs (US$); null: nothing makes videos */
  usd: number | null
  busy: boolean
  readOnly: boolean
  onMake: () => void
  onChange: (patch: { seconds?: number; skip?: boolean; choose?: string }) => void
  onCancel: (jobId: string) => void
  onOpen: (id: string) => void
}) {
  const { scene: s, note } = p
  const title = note.title || 'Untitled'
  const chosen = s.versions.find((v) => v.id === s.chosen)
  const url = useClip(chosen?.file ?? null)
  const making = working(s.job)
  // what making it would send, read when asked for
  const [showSent, setShowSent] = useState(false)
  const [sent, setSent] = useState<{ prompt: string; pictures: number } | { error: string } | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!showSent) return
    let off = false
    setCopied(false)
    videosApi.prompt(s.noteId).then(
      (d) => !off && setSent(d),
      (e: Error) => !off && setSent({ error: e.message }),
    )
    return () => void (off = true)
  }, [showSent, s, note.updatedAt])
  const titleOf = (id: string, was: string) => {
    const m = getNotes(workspaceDoc).get(id)
    return (m && readNote(m).title) || was
  }
  return (
    <li className={`vs-scene${s.skip ? ' skipped' : ''}`} aria-label={`Scene ${p.number}: ${title}`}>
      <div className="vs-title">
        <small>{p.number}</small>
        <h3>{title}</h3>
        {!s.skip && s.changed && !making && <span className="vs-changed">Changed since it was made</span>}
        <button className="icon" onClick={() => p.onOpen(note.id)} aria-label={`Edit “${title}”`} title="Edit this note">
          <Pencil size={15} />
        </button>
      </div>
      {!s.skip && url && <VideoPlayer url={url} name={`Scene ${p.number}: ${title}`} fallback={<p className="vs-hint">This browser can’t play this clip.</p>} />}
      {!s.skip && note.snippet && !chosen && <p className="vs-text">{note.snippet}</p>}
      {!s.skip && (s.uses.length > 0 || s.pictures > 0 || s.left > 0) && (
        <p className="vs-hint">
          {[
            s.uses.length ? `With ${s.uses.map((u) => titleOf(u.id, u.title)).join(', ')}` : '',
            s.more ? `${s.more} linked note${s.more === 1 ? '' : 's'} not sent (eight at most)` : '',
            s.pictures ? `${s.pictures} picture${s.pictures === 1 ? '' : 's'} to go by` : '',
            s.left ? `${s.left} picture${s.left === 1 ? '' : 's'} not sent (six at most, no GIFs)` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {!s.skip && s.problem && <p className="vs-hint">{s.problem}</p>}
      {!s.skip && s.said && (
        <p className="vs-hint">
          The note says {s.said} seconds, but this scene is set to {s.seconds}.
        </p>
      )}
      {!s.skip && s.job?.status === 'failed' && <p className="vs-error">It wasn’t made: {s.job.error}</p>}
      <div className="vs-actions">
        {making ? (
          <Going job={s.job!} onCancel={() => confirm('Stop making this scene? It may be charged all the same.') && p.onCancel(s.job!.id)} />
        ) : (
          !s.skip &&
          !p.readOnly && (
            <>
              <select value={s.seconds} disabled={p.busy} onChange={(e) => p.onChange({ seconds: Number(e.target.value) })} aria-label="Length">
                {Array.from({ length: SCENE_SECONDS.max - SCENE_SECONDS.min + 1 }, (_, i) => i + SCENE_SECONDS.min).map((n) => (
                  <option key={n} value={n}>
                    {n} seconds
                  </option>
                ))}
              </select>
              <button className={chosen && !s.changed ? '' : 'primary'} disabled={p.busy || p.usd === null || Boolean(s.problem)} onClick={p.onMake}>
                <Clapperboard size={15} aria-hidden /> {chosen ? 'Redo' : 'Make'}
                {p.usd !== null && ` · about ${money(p.usd)}`}
              </button>
            </>
          )
        )}
        {!s.skip && s.versions.length > 1 && (
          <select value={s.chosen ?? ''} disabled={p.busy || p.readOnly} onChange={(e) => p.onChange({ choose: e.target.value })} aria-label="Version in the video">
            {s.versions.map((v, i) => (
              <option key={v.id} value={v.id}>
                Version {i + 1} · {new Date(v.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              </option>
            ))}
          </select>
        )}
        {!making && !p.readOnly && (
          <button className="link" disabled={p.busy} onClick={() => p.onChange({ skip: !s.skip })}>
            {s.skip ? 'Not a scene. Put it in the video' : 'Leave it out'}
          </button>
        )}
        {!s.skip && !s.problem && (
          <button className="link" aria-expanded={showSent} onClick={() => setShowSent(!showSent)}>
            What’s sent
          </button>
        )}
        {p.readOnly && <span className="vs-hint">This note is read only.</span>}
      </div>
      {showSent && !s.skip && !s.problem && (
        <div className="vs-sent">
          {!sent && <p className="vs-hint">Loading…</p>}
          {sent && 'error' in sent && <p className="vs-error">{sent.error}</p>}
          {sent && 'prompt' in sent && (
            <>
              <pre tabIndex={0} aria-label={`What’s sent for “${title}”`}>{sent.prompt}</pre>
              {sent.pictures > 0 && (
                <p className="vs-hint">
                  {sent.pictures === 1 ? 'One picture goes' : `${sent.pictures} pictures go`} with it. To use these words elsewhere, add the pictures there too.
                </p>
              )}
              <button onClick={() => void copyText(sent.prompt).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy prompt'}</button>
            </>
          )}
        </div>
      )}
    </li>
  )
}

/** A clip's address on this device (it's fetched, and kept, the first time). */
function useClip(file: string | null) {
  const [got, setGot] = useState<{ file: string; url: string | null } | null>(null)
  useEffect(() => {
    if (!file) return
    let off = false
    void attachmentUrl(file).then((url) => !off && setGot({ file, url }))
    return () => void (off = true)
  }, [file])
  return got && got.file === file ? got.url : null
}

/** The joined video: played here, or saved. */
function Joined({ folderId, name, data }: { folderId: string; name: string; data: Scenes }) {
  const [shown, setShown] = useState<{ at: number; url: string } | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const v = data.video
  useEffect(() => () => void (shown && URL.revokeObjectURL(shown.url)), [shown])
  const get = (then: (b: Blob) => unknown) => async () => {
    setErr('')
    setLoading(true)
    try {
      await then(await videosApi.file(folderId))
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setErr((e as Error).message)
    }
    setLoading(false)
  }
  return (
    <>
      {data.joining && working(data.joining) && <Going job={data.joining} />}
      {data.joining?.status === 'failed' && <p className="vs-error">{data.joining.error}</p>}
      {err && <p className="vs-error">{err}</p>}
      {v && shown?.at === v.at && <VideoPlayer url={shown.url} name={name} fallback={<p className="vs-hint">This browser can’t play it. Save it to watch it.</p>} />}
      {v && (
        <div className="vs-actions">
          <span>
            The video, {length(v.seconds)}
            {v.changed && ' · made before the last changes'}
          </span>
          {shown?.at !== v.at && (
            <button disabled={loading} onClick={() => void get((b) => setShown({ at: v.at, url: URL.createObjectURL(b) }))()}>
              <Film size={15} aria-hidden /> Watch it
            </button>
          )}
          <button disabled={loading} onClick={() => void get((b) => saveBlob(b, `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Video'}.mp4`))()}>
            <Download size={15} aria-hidden /> Save
          </button>
        </div>
      )}
    </>
  )
}
