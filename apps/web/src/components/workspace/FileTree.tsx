import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, ChevronDown, ChevronRight, File, Folder, RotateCw, Search } from 'lucide-react'
import { projectUrl, wapi, type DirEntry } from '../../lib/workspaceApi'
import { useLive } from '../../lib/useLive'

/**
 * The project's files: folders open where they are, and a search over every
 * file's path finds one by name. Each file and folder can be opened or handed
 * to Claude ("@path"; in another repository of the project its full path, as Claude starts in the main one).
 */
export function FileTree({ project, repo = null, onOpen, onSendToAi, ai, live = true }: { project: string; /** one of its other repositories; null: the main one */ repo?: { id: string; dir: string } | null; onOpen: (path: string) => void; onSendToAi: (ref: string) => void; /** the AI this project works with, by name */ ai: string; live?: boolean }) {
  const repoId = repo?.id ?? null
  const ref_ = repo ? `@${repo.dir}/` : '@'
  const [dirs, setDirs] = useState<Record<string, DirEntry[] | 'loading' | { error: string }>>({})
  const [open, setOpen] = useState<Set<string>>(new Set(['']))
  const [find, setFind] = useState('')
  const [all, setAll] = useState<string[] | null>(null)

  const loadDir = async (p: string) => {
    setDirs((d) => ({ ...d, [p]: 'loading' }))
    try {
      const r = await wapi<{ entries: DirEntry[] }>('GET', projectUrl(project, repoId, 'files', { path: p }))
      setDirs((d) => ({ ...d, [p]: r.entries }))
    } catch (e) {
      setDirs((d) => ({ ...d, [p]: { error: (e as Error).message } }))
    }
  }

  // the open folders keep up with the terminal and Claude by themselves (new, renamed and deleted files)
  const at = useRef('')
  at.current = `${project}/${repoId ?? ''}`
  useLive(async () => {
    const was = at.current
    const shown = [...open].filter((p) => Array.isArray(dirs[p]))
    for (const p of shown) {
      const r = await wapi<{ entries: DirEntry[] }>('GET', projectUrl(project, repoId, 'files', { path: p })).catch(() => null)
      if (at.current !== was) return
      if (r) setDirs((d) => (Array.isArray(d[p]) && JSON.stringify(d[p]) === JSON.stringify(r.entries) ? d : { ...d, [p]: r.entries }))
    }
    // the search's list of every file is looked up again the next time it's needed
    if (!find) setAll(null)
  }, 8000, live)

  useEffect(() => {
    setDirs({})
    setOpen(new Set(['']))
    setAll(null)
    setFind('')
    void loadDir('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, repoId])

  useEffect(() => {
    if (!find || all) return
    void wapi<{ paths: string[] }>('GET', projectUrl(project, repoId, 'all-files')).then((r) => setAll(r.paths), () => setAll([]))
  }, [find, all, project, repoId])

  const found = useMemo(() => {
    if (!find || !all) return []
    const words = find.toLowerCase().split(/\s+/).filter(Boolean)
    return all
      .filter((p) => words.every((w) => p.toLowerCase().includes(w)))
      .sort((a, b) => Number(!a.toLowerCase().split('/').pop()!.includes(words[0])) - Number(!b.toLowerCase().split('/').pop()!.includes(words[0])) || a.length - b.length)
      .slice(0, 200)
  }, [find, all])

  const toggle = (p: string) => {
    const next = new Set(open)
    if (next.has(p)) next.delete(p)
    else {
      next.add(p)
      if (!dirs[p] || typeof dirs[p] === 'object' && 'error' in (dirs[p] as object)) void loadDir(p)
    }
    setOpen(next)
  }

  const row = (p: string, e: DirEntry, depth: number) => (
    <li key={p}>
      <div className="ws-tree-row" style={{ paddingLeft: 8 + depth * 14 }}>
        <button className="ws-tree-name" onClick={() => (e.dir ? toggle(p) : onOpen(p))} title={p}>
          {e.dir ? open.has(p) ? <ChevronDown size={14} /> : <ChevronRight size={14} /> : <span className="ws-tree-gap" />}
          {e.dir ? <Folder size={14} /> : <File size={14} />}
          <span>{e.name}</span>
        </button>
        <button className="ws-tree-ai" onClick={() => onSendToAi(`${ref_}${p}${e.dir ? '/' : ''} `)} title={`Send to ${ai}`} aria-label={`Send ${p} to ${ai}`}>
          <Bot size={13} />
        </button>
      </div>
      {e.dir && open.has(p) && list(p, depth + 1)}
    </li>
  )

  const list = (p: string, depth: number) => {
    const d = dirs[p]
    if (!d || d === 'loading') return <p className="ws-tree-note" style={{ paddingLeft: 8 + depth * 14 }}>Loading…</p>
    if ('error' in d) return <p className="ws-tree-note" style={{ paddingLeft: 8 + depth * 14 }}>❌ {d.error}</p>
    if (!d.length) return <p className="ws-tree-note" style={{ paddingLeft: 8 + depth * 14 }}>Empty</p>
    return <ul className="ws-tree">{d.map((e) => row(p ? `${p}/${e.name}` : e.name, e, depth))}</ul>
  }

  return (
    <div className="ws-files">
      <div className="ws-side-head">
        <label className="ws-find">
          <Search size={14} />
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a file" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
        <button className="icon" onClick={() => (setAll(null), void loadDir(''), [...open].filter(Boolean).forEach((p) => void loadDir(p)))} title="Reload the files">
          <RotateCw size={14} />
        </button>
      </div>
      <div className="ws-side-body">
        {find ? (
          !all ? (
            <p className="ws-tree-note">Looking…</p>
          ) : found.length ? (
            <ul className="ws-tree">
              {found.map((p) => (
                <li key={p}>
                  <div className="ws-tree-row">
                    <button className="ws-tree-name" onClick={() => onOpen(p)} title={p}>
                      <File size={14} />
                      <span>
                        {p.split('/').pop()}
                        <small> {p.split('/').slice(0, -1).join('/')}</small>
                      </span>
                    </button>
                    <button className="ws-tree-ai" onClick={() => onSendToAi(`${ref_}${p} `)} title={`Send to ${ai}`}>
                      <Bot size={13} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ws-tree-note">No file called that.</p>
          )
        ) : (
          list('', 0)
        )}
      </div>
    </div>
  )
}
