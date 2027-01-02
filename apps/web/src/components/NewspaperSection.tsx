import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FileUp, Loader2, Newspaper, Plus, Trash2 } from 'lucide-react'
import { FullAddress } from './FullAddress'
import { apiUrl } from '../lib/settings'
import { api } from '../lib/api'
import { errorText, navigateToNote, waitJob, type Job } from '../lib/jobs'
import { showActionToast, showToast } from '../lib/toast'

interface Feed {
  kind: string
  id: string
  url: string
  title: string
  max: number
  whole: boolean
}
interface Paper {
  id: string
  papers: { id: string; name: string }[]
  enabled: boolean
  name: string
  hour: number
  days: number[]
  todos: boolean
  pictures: boolean
  keep: number
  feeds: Feed[]
  errors: Record<string, string>
  latest: { noteId: string; at: number } | null
  /** web pages saved for the next paper, and the paper they go in (an older server has neither) */
  pages?: { id: string; url: string; title: string; error?: string }[]
  pagesTo?: string
}

const dayName = (d: number, weekday: 'short' | 'long') => new Date(2026, 9, 4 + d).toLocaleDateString(undefined, { weekday })
const DAYS = [1, 2, 3, 4, 5, 6, 0]
const HOURS = Array.from({ length: 24 }, (_, h) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' }))
const MANY = [1, 2, 3, 5, 10, 15, 25]
const KEEP: [number, string][] = [
  [1, 'one day'],
  [7, 'a week'],
  [14, 'two weeks'],
  [30, 'a month'],
  [0, 'always'],
]
const host = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Settings › Sharing & backups › Newspaper: the news feeds, and when a paper is made of them (the server's newspaper.ts). */
export function NewspaperSection() {
  const [paper, setPaper] = useState<Paper | null>(null)
  const [catalog, setCatalog] = useState<string[][]>([])
  const [address, setAddress] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState<'add' | 'save' | 'make' | null>(null)
  const [error, setError] = useState('')
  const [said, setSaid] = useState('')
  const opml = useRef<HTMLInputElement>(null)
  const show = (p: Paper) => {
    setPaper(p)
    setName(p.name)
  }
  useEffect(() => {
    // (a server that's older than the app doesn't have it)
    void api<Paper>('GET', '/api/newspaper').then(show, () => {})
  }, [])
  if (!paper) return null

  const base = '/api/newspaper'
  const path = (id: string) => !id || id === 'first' ? base : base + '/papers/' + id
  const current = path(paper.id)
  const pages = paper.pages ?? []
  const canMake = paper.feeds.length > 0 || (pages.length > 0 && paper.pagesTo === paper.id)
  const run = async (what: 'add' | 'save', ask: () => Promise<Paper>) => {
    setBusy(what)
    setError('')
    setSaid('')
    try {
      const p = await ask()
      show(p)
      return p
    } catch (e) {
      setError((e as Error).message)
      return null
    } finally {
      setBusy(null)
    }
  }
  /** shown at once, and put back when the server says no */
  const atOnce = async (next: Paper, ask: () => Promise<Paper>) => {
    setPaper(next)
    if (!(await run('save', ask))) setPaper(paper)
  }
  const save = (patch: Partial<Paper>) => void atOnce({ ...paper, ...patch }, () => api('PUT', current, patch))
  const change = (f: Feed, patch: Partial<Feed>) => void atOnce({ ...paper, feeds: paper.feeds.map((x) => (x.id === f.id ? { ...x, ...patch } : x)) }, () => api('PUT', `${current}/feeds/${f.id}`, patch))
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!address.trim() || busy) return
    if (await run('add', () => api('POST', current + '/feeds', { url: address }))) setAddress('')
  }
  const take = async (file: File | undefined) => {
    if (!file) return
    const got = { added: 0, left: 0 }
    const ok = await run('add', async () => {
      const r = await api<Paper & typeof got>('POST', current + '/feeds', { opml: await file.text() })
      Object.assign(got, { added: r.added, left: r.left })
      return r
    })
    if (ok) setSaid(got.added ? `Added ${got.added} feed${got.added === 1 ? '' : 's'}.${got.left ? ` There was no room for ${got.left} more.` : ''}` : 'You have all of those already.')
  }
  const make = async () => {
    setBusy('make')
    setError('')
    setSaid('')
    try {
      const { job } = await api<{ job: Job }>('POST', current + '/run')
      const done = await waitJob(job.id)
      const note = typeof done.result?.noteId === 'string' ? done.result.noteId : null
      const text = String(done.result?.text ?? '')
      setSaid(text)
      // (Settings may be closed by now)
      if (note) showActionToast('Your newspaper is ready', 'Read', () => navigateToNote(note))
      else showToast(text)
      setPaper(await api<Paper>('GET', current))
    } catch (e) {
      setError(errorText(e) ?? '')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="newspaper">
      <p className="hint">
        The websites, blogs and channels you follow, gathered into a newspaper of your own: a front page, then the articles. Each one is a book in your notes, to read here, also offline, or on
        an e-reader with KOReader. No AI is used.
      </p>
      {paper.papers && (
        <div className="row">
          <select aria-label="Newspaper" value={paper.id} disabled={Boolean(busy)} onChange={e => {
            const next = path(e.target.value)
            setAddress('')
            void run('save', () => api('GET', next))
          }}>
            {paper.papers.map((p, i) => <option key={p.id} value={p.id}>{i + 1}. {p.name}</option>)}
          </select>
          <button type="button" disabled={Boolean(busy)} onClick={() => {
            const title = prompt('Name your new newspaper')
            if (!title?.trim()) return
            setAddress('')
            void run('save', () => api('POST', base + '/papers', { name: title }))
          }}><Plus size={15} /> New newspaper</button>
          {paper.id !== 'first' && <button type="button" disabled={Boolean(busy)} onClick={() => {
            if (confirm('Remove “' + paper.name + '” and its feeds? Books already made will stay.')) {
              setAddress('')
              void run('save', () => api('DELETE', current))
            }
          }}>Remove newspaper</button>}
        </div>
      )}
      <label>
        Its name
        <input disabled={Boolean(busy)} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() !== paper.name && save({ name })} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      </label>
      <details onToggle={e => {
        if (e.currentTarget.open && !catalog.length) void import('./newsFeeds').then(m => setCatalog(m.newsFeeds), () => setError('Couldn’t load the feed list.'))
      }}>
        <summary>Choose from popular feeds</summary>
        <div className="row">
          {catalog.map(([label, url]) => {
            const added = paper.feeds.some(f => f.url === url)
            return <button key={url} type="button" disabled={added || Boolean(busy)} onClick={() => void run('add', () => api('POST', current + '/feeds', { url }))}>
              {added ? '✓ ' : '+ '}{label}
            </button>
          })}
        </div>
      </details>
      <form className="row" onSubmit={(e) => void add(e)}>
        <input value={address} inputMode="url" placeholder="A website or feed, like example.com" aria-label="Website or feed to add" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setAddress(e.target.value)} />
        <button type="submit" className={paper.feeds.length ? '' : 'primary'} disabled={Boolean(busy) || !address.trim()}>
          {busy === 'add' ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} Add
        </button>
      </form>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {paper.feeds.length > 0 && <p className="hint">We guess the label from the feed address. Change it here for all articles from that feed.</p>}
      {paper.feeds.length > 0 && (
        <ul className="newspaper-feeds" aria-label="Feeds">
          {paper.feeds.map((f) => (
            <li key={f.id}>
              <div className="newspaper-feed">
                <b>{f.title}</b>
                <small>{host(f.url)}</small>
                {paper.errors[f.id] && <small className="error-text">Couldn’t be read last time: {paper.errors[f.id]}</small>}
              </div>
              <select value={f.kind} disabled={Boolean(busy)} aria-label={`Article type for ${f.title}`} onChange={e => change(f, { kind: e.target.value })}>
                <option>Reporting</option>
                <option>Analysis</option>
                <option>Opinion</option>
              </select>
              <select value={f.max} disabled={Boolean(busy)} aria-label={`Articles from ${f.title}, at most`} onChange={(e) => change(f, { max: Number(e.target.value) })}>
                {[...new Set([...MANY, f.max])].sort((a, b) => a - b).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? '1 article' : `Up to ${n} articles`}
                  </option>
                ))}
              </select>
              <label className="check" title="When the feed only has a summary, get the article from its website">
                <input type="checkbox" checked={f.whole} disabled={Boolean(busy)} onChange={(e) => change(f, { whole: e.target.checked })} /> Whole articles
              </label>
              <button type="button" className="icon" disabled={Boolean(busy)} aria-label={`Remove ${f.title}`} title="Remove" onClick={() => void run('save', () => api('DELETE', `${current}/feeds/${f.id}`))}>
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {paper.pages && (
        <>
          <h4>Saved pages</h4>
          <p className="hint">
            {pages.length ? 'These go in the next newspaper, under “Saved by you”, and then leave this list.' : 'None waiting.'} Save a page with “Add to my newspaper” in Import › Web, the browser clipper or the iPhone’s share sheet.
          </p>
          {paper.papers.length > 1 && (
            <label>
              Saved pages go in
              <select value={paper.pagesTo} disabled={Boolean(busy)} onChange={(e) => save({ pagesTo: e.target.value })}>
                {paper.papers.map((p, i) => (
                  <option key={p.id} value={p.id}>
                    {i + 1}. {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {pages.length > 0 && (
            <ul className="newspaper-feeds" aria-label="Saved pages">
              {pages.map((p) => (
                <li key={p.id}>
                  <div className="newspaper-feed">
                    <a href={p.url} target="_blank" rel="noopener noreferrer">
                      {p.title}
                    </a>
                    <small>{host(p.url)}</small>
                    {p.error && <small className="error-text">Couldn’t be read last time: {p.error}</small>}
                  </div>
                  <button type="button" className="icon" disabled={Boolean(busy)} aria-label={`Remove ${p.title}`} title="Remove" onClick={() => void run('save', () => api('DELETE', `${current}/pages/${p.id}`))}>
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="row">
        {canMake && (
          <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void make()}>
            {busy === 'make' ? <Loader2 size={15} className="spin" /> : <Newspaper size={15} />} {busy === 'make' ? 'Making your newspaper…' : 'Make one now'}
          </button>
        )}
        {paper.latest && (
          <button type="button" onClick={() => navigateToNote(paper.latest!.noteId)}>
            Open the latest
          </button>
        )}
        <button type="button" disabled={Boolean(busy)} onClick={() => opml.current?.click()}>
          <FileUp size={15} /> Feeds from another reader (OPML)…
        </button>
        <input
          ref={opml}
          type="file"
          accept=".opml,.xml,text/xml,application/xml"
          hidden
          onChange={(e) => {
            void take(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </div>
      {said && (
        <p className="status" role="status">
          {said}
        </p>
      )}
      {(canMake || paper.pages) && (
        <>
          <label className="check">
            <input type="checkbox" checked={paper.enabled} disabled={Boolean(busy)} onChange={(e) => save({ enabled: e.target.checked })} /> Make one by itself
          </label>
          {paper.enabled && (
            <div className="row newspaper-when">
              <div className="newspaper-days" role="group" aria-label="Days">
                {DAYS.map((d) => (
                  <button key={d} type="button" aria-pressed={paper.days.includes(d)} aria-label={dayName(d, 'long')} disabled={Boolean(busy)} onClick={() => save({ days: paper.days.includes(d) ? paper.days.filter((x) => x !== d) : [...paper.days, d] })}>
                    {dayName(d, 'short')}
                  </button>
                ))}
              </div>
              <select value={paper.hour} disabled={Boolean(busy)} aria-label="Time" onChange={(e) => save({ hour: Number(e.target.value) })}>
                {HOURS.map((h, i) => (
                  <option key={i} value={i}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={paper.pictures} disabled={Boolean(busy)} onChange={(e) => save({ pictures: e.target.checked })} /> With pictures
          </label>
          <label className="check">
            <input type="checkbox" checked={paper.todos} disabled={Boolean(busy)} onChange={(e) => save({ todos: e.target.checked })} /> To-dos due that day on the front page
          </label>
          <label>
            Keep a newspaper
            <select value={paper.keep} disabled={Boolean(busy)} onChange={(e) => save({ keep: Number(e.target.value) })}>
              {KEEP.map(([n, label]) => (
                <option key={n} value={n}>
                  {label}
                </option>
              ))}
            </select>
            <span className="hint">Older ones go to Recently Deleted when a new one is made, and are deleted for good a month later. Those you wrote or marked something in, pinned, or moved to another folder stay.</span>
          </label>
        </>
      )}
      {paper.id && <details>
        <summary>Read on Kindle with KOReader</summary>
        <p className="hint">Turn on book downloads in KOReader settings here. In KOReader, add this address as an OPDS catalog using your Nodaro KOReader name and password. Tick Sync catalog to fetch new issues when you sync.</p>
        <FullAddress label={paper.name} value={apiUrl('/koreader/opds/papers/' + paper.id)} />
      </details>}
    </div>
  )
}
