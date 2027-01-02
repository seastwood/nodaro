import { useEffect, useState } from 'react'
import { FolderGit2, Loader2, Plus, X } from 'lucide-react'
import { wapi, type Project, type ProjectRepo, type RepoAdding } from '../../lib/workspaceApi'
import { useLive } from '../../lib/useLive'

type Repos = { repos: ProjectRepo[]; adding: RepoAdding[] }

/** The folder's own name: what the main repository is called in the lists. */
const mainName = (p: Project) => p.dir.split('/').pop() || p.name

/** "~/projects/api" for a folder under the home folder */
const short = (dir: string) => dir.replace(/^\/(Users|home)\/[^/]+\/|^\/root\/|^\/c\/Users\/[^/]+\//, '~/')

/** Files and Git: which of the project's repositories they show. Nothing for a project with one. */
export function RepoPicker({ project, repo, onPick }: { project: Project; repo: string | null; onPick: (repo: string | null) => void }) {
  if (!project.repos?.length) return null
  return (
    <label className="ws-repo-pick" title="This project has several repositories: choose the one to see here">
      <FolderGit2 size={14} />
      <select value={repo ?? ''} onChange={(e) => onPick(e.target.value || null)} aria-label="Repository">
        <option value="">{mainName(project)} (main)</option>
        {project.repos.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * Edit project › Repositories: the main one and the others, adding one (cloned,
 * or a folder that's there) and taking one off the list. Each acts at once, not
 * with the form's Save; cloning goes on in the background on the server.
 */
export function ProjectRepos({ project, dirs, unsaved = false, onChanged }: { project: Project; /** folders to offer */ dirs: string[]; /** a file open in this project has changes not saved */ unsaved?: boolean; onChanged: () => void }) {
  const [r, setR] = useState<Repos>({ repos: project.repos ?? [], adding: [] })
  const [clone, setClone] = useState('')
  const [dir, setDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [said, setSaid] = useState<string[]>([])
  const url = `/api/projects/${project.id}/repos`
  const take = (n: Repos) => {
    setR(n)
    if (JSON.stringify(n.repos) !== JSON.stringify(r.repos)) onChanged()
  }
  const look = async () => take(await wapi<Repos>('GET', url))
  useEffect(() => {
    void look().catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url])
  useLive(look, 3000, !busy)
  const act = async (method: string, path: string, body?: unknown) => {
    setBusy(true)
    setError(null)
    try {
      take(await wapi<Repos>(method, path, body))
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  const makeMain = async (x: ProjectRepo) => {
    // (the open files move with their folders, and are read again)
    if (unsaved) return setError('Save your open files first.')
    if (!confirm(`Make ${x.name} the main repository? The AI and new terminal tabs will start in ${short(x.dir)}.`)) return
    setBusy(true)
    setError(null)
    setSaid([])
    try {
      const done = await wapi<{ project: Project; messages: string[] }>('POST', `${url}/${x.id}/main`)
      setR((now) => ({ ...now, repos: done.project.repos ?? [] }))
      setSaid(done.messages)
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const can = Boolean(clone.trim() || dir.trim()) && !busy
  const add = async () => {
    if (can && (await act('POST', url, { clone: clone.trim() || undefined, dir: dir.trim() || undefined }))) (setClone(''), setDir(''))
  }
  // (inside the project's form: Enter here adds the repository, it doesn't save the project)
  const enter = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    void add()
  }
  const plain = { autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false }
  return (
    <fieldset className="ws-also-on ws-repos">
      <legend>Repositories</legend>
      <ul>
        <li>
          <span>
            {mainName(project)} <small>main · {short(project.dir)}</small>
          </span>
        </li>
        {r.repos.map((x) => (
          <li key={x.id}>
            <span>
              {x.name} <small>{short(x.dir)}</small>
            </span>
            <button type="button" className="ws-repo-main" disabled={busy} onClick={() => void makeMain(x)} aria-label={`Make ${x.name} the main repository`} title="The AI and new terminal tabs start in the main repository">
              Make main
            </button>
            <button
              type="button"
              className="icon"
              disabled={busy}
              onClick={() => confirm(`Take ${x.name} out of this project? Its folder (${short(x.dir)}) stays where it is.`) && void act('DELETE', `${url}/${x.id}`)}
              aria-label={`Take ${x.name} out of the project`}
              title="Take it out of the project (its folder stays)"
            >
              <X size={14} />
            </button>
          </li>
        ))}
        {r.adding.map((x) => (
          <li key={x.id}>
            <span>
              {x.state === 'adding' ? <Loader2 size={13} className="spin" /> : '❌'} {x.name} <small>{x.state === 'adding' ? 'Being added…' : x.error}</small>
            </span>
            {x.state === 'failed' && (
              <button type="button" className="icon" disabled={busy} onClick={() => void act('DELETE', `${url}/${x.id}`)} aria-label={`Dismiss ${x.name}`} title="Dismiss">
                <X size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <input value={clone} onChange={(e) => setClone(e.target.value)} onKeyDown={enter} placeholder="Clone: owner/repository, or a git address" aria-label="Repository to clone" {...plain} />
      <input value={dir} onChange={(e) => setDir(e.target.value)} onKeyDown={enter} placeholder={clone.trim() ? 'Into this folder (optional)' : 'Or the folder of one that’s there'} aria-label="The repository’s folder" list="ws-repo-dirs" {...plain} />
      <datalist id="ws-repo-dirs">
        {dirs.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
      {said.map((m) => (
        <p className="hint" key={m} role="status">
          {m}
        </p>
      ))}
      {error && <p className="status">❌ {error}</p>}
      <button type="button" className="ws-repo-add" onClick={() => void add()} disabled={!can}>
        <Plus size={14} /> {busy ? 'Adding…' : 'Add repository'}
      </button>
      <p className="hint">For a project split over several repositories, all on the same computer. Claude can work in each, and Files and Git let you choose one. Automations commit to every repository a to-do changed.</p>
    </fieldset>
  )
}
