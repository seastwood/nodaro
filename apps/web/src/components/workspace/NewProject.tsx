// Workspace (Workspace.tsx): a new or edited project, and the banners about where a project runs.
import { useEffect, useState } from 'react'
import { Laptop } from 'lucide-react'
import { wapi, type Project } from '../../lib/workspaceApi'
import { ClaudeSetup, type ClaudeHere } from './ClaudeSignIn'
import { TmuxSetup } from './TmuxSetup'
import { ProjectRepos } from './ProjectRepos'

export interface MachineBrief {
  id: string
  name: string
  host: string
  user: string
  ready: boolean
  online: boolean | null
  error: string | null
  claude?: ClaudeHere | null
  /** only while a project there is set to Codex */
  codex?: ClaudeHere | null
}

/**
 * What keeps runs from working where this project is, with the fix in place: Claude isn't installed or signed in
 * there, or (only when Claude is fine) there's no tmux to watch runs in. One line at most, whatever is wrong.
 * `signIn`: Claude's sign-in asked for from the project menu.
 */
export function ProjectWarnings({
  project,
  info,
  live,
  signIn,
  onSignIn,
  onChanged,
  onTerminal,
}: {
  project: Project
  info: { machines: MachineBrief[]; claude: ClaudeHere | null; codex?: ClaudeHere | null }
  live: boolean
  signIn: boolean
  onSignIn: (open: boolean) => void
  onChanged: () => void
  onTerminal: (command: string) => void
}) {
  const [claudeShown, setClaudeShown] = useState(false)
  const m = project.machineId ? info.machines.find((x) => x.id === project.machineId) : null
  if (project.machineId && (!m || !m.ready || m.online === false)) return null
  const where = m?.id ?? 'server'
  const name = m?.name ?? 'the server'
  // the AI this project works with
  const agent = project.ai ?? 'claude'
  // (keys of their own: two neighbours with the same key leave dead copies behind when React redraws them)
  return (
    <>
      <ClaudeSetup key={`${agent}-${where}`} agent={agent} banner where={where} name={name} claude={(m ?? info)[agent] ?? null} onChanged={onChanged} live={live} open={signIn} onOpen={onSignIn} onShown={setClaudeShown} />
      {!claudeShown && <TmuxSetup key={`tmux-${where}`} banner where={where} name={name} onTerminal={onTerminal} />}
    </>
  )
}

/** where the project's code is: its folder, and the computer's name (and "offline") when it's not on the server */
export function ProjectWhere({ project, info }: { project: Project; info: { home: string; machines: MachineBrief[] } | null }) {
  const m = project.machineId ? info?.machines.find((x) => x.id === project.machineId) : null
  const dir = m ? project.dir.replace(/^\/(Users|home)\/[^/]+/, '~') : project.dir.replace(info?.home ?? '\0', '~')
  return (
    <span className="ws-dir" title={m ? `${m.name}: ${project.dir}${m.online === false ? ` – offline${m.error ? `: ${m.error}` : ''}` : ''}` : project.dir}>
      {m && (
        <span className={`ws-dir-machine${m.online === false ? ' off' : ''}`}>
          <Laptop size={12} /> {m.name}
          {m.online === false ? ' (offline)' : ''}
        </span>
      )}
      {dir}
    </span>
  )
}

export function NewProject({
  info,
  editing = null,
  folders,
  onCancel,
  unsaved,
  onMade,
  onChanged,
  onComputers,
}: {
  info: { home: string; dirs: string[]; machines: MachineBrief[] }
  /** a project to change instead of making one: its name, computer, folder and notes */
  editing?: Project | null
  folders: { id: string; name: string; parentId: string | null }[]
  onCancel: () => void
  /** a file open in the project being edited has changes not saved */
  unsaved?: boolean
  onMade: (p: Project, messages: string[]) => void
  /** its repositories changed (that's saved at once) */
  onChanged: () => void
  onComputers: () => void
}) {
  const [machineId, setMachineId] = useState(editing?.machineId ?? '')
  const [there, setThere] = useState<{ home: string; dirs: string[] } | null>(null)
  const [thereError, setThereError] = useState<string | null>(null)
  useEffect(() => {
    setThere(null)
    setThereError(null)
    if (!machineId) return
    let live = true
    wapi<{ home: string; dirs: string[] }>('GET', `/api/machines/${machineId}/suggestions`).then(
      (r) => live && setThere(r),
      (e: Error) => live && setThereError(e.message),
    )
    return () => {
      live = false
    }
  }, [machineId])
  const where = machineId ? (there ?? { home: '', dirs: [] }) : info
  const machine = info.machines.find((m) => m.id === machineId)
  const [clone, setClone] = useState('')
  const [name, setName] = useState(editing?.name ?? '')
  const [dir, setDir] = useState('')
  const [folderId, setFolderId] = useState(editing?.folderId ?? '')
  const [alsoOn, setAlsoOn] = useState<string[]>(editing?.alsoOn ?? [])
  const [commitMode, setCommitMode] = useState<string>(editing?.commitMode ?? '')
  const [ai, setAi] = useState<'claude' | 'codex'>(editing?.ai ?? 'claude')
  const [commitRest, setCommitRest] = useState(editing?.commitRest === true)
  const [reviewFirst, setReviewFirst] = useState(editing?.reviewFirst === true)
  // the computers it isn't on: the server, and each confirmed machine
  const others = [{ id: 'server', name: 'This server', online: true as boolean | null }, ...info.machines.filter((m) => m.ready).map((m) => ({ id: m.id, name: m.name, online: m.online }))].filter((c) => c.id !== (machineId || 'server'))
  const moved = Boolean(editing) && (machineId !== (editing?.machineId ?? '') || dir.trim() !== '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const guess = name || clone.replace(/\.git$/, '').split(/[/:]/).pop() || dir.split('/').pop() || ''
  const slug = guess.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return (
    <form
      className="ws-new"
      onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        if (editing) {
          // only what changed; an empty folder means "the same one" (under the other computer's home when moving)
          const body: Record<string, unknown> = {}
          if (name.trim() && name.trim() !== editing.name) body.name = name.trim()
          if (machineId !== (editing.machineId ?? '')) body.machineId = machineId || null
          if (dir.trim()) body.dir = dir.trim()
          if (folderId !== (editing.folderId ?? '')) body.folderId = folderId || null
          const keep = alsoOn.filter((x) => others.some((c) => c.id === x))
          if (keep.slice().sort().join() !== (editing.alsoOn ?? []).slice().sort().join()) body.alsoOn = keep
          if (commitMode !== (editing.commitMode ?? '')) body.commitMode = commitMode || null
          if (ai !== (editing.ai ?? 'claude')) body.ai = ai
          if (commitRest !== (editing.commitRest === true)) body.commitRest = commitRest
          if (reviewFirst !== (editing.reviewFirst === true)) body.reviewFirst = reviewFirst
          void wapi<{ project: Project; messages: string[] }>('PATCH', `/api/projects/${editing.id}`, body)
            .then((r) => onMade(r.project, r.messages.length ? r.messages : ['Saved.']), (err: Error) => setError(err.message))
            .finally(() => setBusy(false))
          return
        }
        wapi<{ project: Project; messages: string[] }>('POST', '/api/projects', { clone: clone.trim() || undefined, name: name.trim() || undefined, dir: dir.trim() || undefined, folderId: folderId || null, machineId: machineId || null, ai })
          .then((r) => onMade(r.project, r.messages), (err: Error) => setError(err.message))
          .finally(() => setBusy(false))
      }}
    >
      <h3>{editing ? `Edit “${editing.name}”` : 'New project'}</h3>
      {editing ? (
        <p className="hint">
          Move it to another computer, point it at another folder, or rename it. Its notes, memory, to-dos and Automations stay with it. Files aren’t copied: if the folder isn’t on the new computer, it’s cloned from the
          repository’s origin, and the old folder is left as it was.
        </p>
      ) : (
        <p className="hint">Code in a folder on your server or another computer, paired with a folder of notes. The AI working in it gets your notes for it, remembers what it learned, and can work on its to-dos. More repositories can be added to it afterwards, in Edit project.</p>
      )}
      <label>
        On
        <select
          value={machineId}
          onChange={(e) => {
            if (e.target.value === '__add') return onComputers()
            setMachineId(e.target.value)
          }}
        >
          <option value="">This server</option>
          {info.machines
            .filter((m) => m.ready)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.online === false ? ' (offline)' : ''}
              </option>
            ))}
          <option value="__add">{info.machines.length ? 'Computers…' : 'Another computer (your MacBook)…'}</option>
        </select>
      </label>
      {thereError && <p className="status">❌ {thereError}</p>}
      {!editing && (
        <label>
          Clone from GitHub (optional)
          <input value={clone} onChange={(e) => setClone(e.target.value)} placeholder="owner/repository, or a git address" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
      )}
      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={guess || 'My project'} />
      </label>
      <label>
        {machine ? `Folder on ${machine.name}` : 'Folder on the server'}
        <input value={dir} onChange={(e) => setDir(e.target.value)} placeholder={editing ? `Same folder: ${editing.dir.replace(/^\/(Users|home)\/[^/]+\/|^\/root\//, '~/')}` : `~/projects/${slug || 'name'}`} list="ws-dirs" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <datalist id="ws-dirs">
          {where.dirs.map((d) => (
            <option key={d} value={where.home ? d.replace(where.home, '~') : d} />
          ))}
        </datalist>
      </label>
      {editing &&
        (moved ? (
          editing.repos?.length && machineId !== (editing.machineId ?? '') ? <p className="hint">Its other repositories come along: used if they’re on the new computer already, else cloned from their origin.</p> : null
        ) : (
          <ProjectRepos project={editing} dirs={where.dirs.map((d) => (where.home ? d.replace(where.home, '~') : d))} unsaved={unsaved} onChanged={onChanged} />
        ))}
      <label>
        Its notes
        <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
          {(!editing || !editing.folderId) && <option value="">{editing ? 'None' : 'A new folder, named after it'}</option>}
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name || 'Untitled folder'}
            </option>
          ))}
        </select>
      </label>
      <label>
        Which AI works on it
        <select value={ai} onChange={(e) => setAi(e.target.value as 'claude' | 'codex')}>
          <option value="claude">Claude (Claude Code)</option>
          <option value="codex">Codex (ChatGPT)</option>
        </select>
        <small className="hint">For its terminal tabs and new automations. If it isn’t installed or signed in on that computer, the Workspace offers to do that.{editing ? ' Automations you already have keep the AI chosen in them.' : ''}</small>
      </label>
      {editing && (
        <label>
          When an AI to-do is done
          <select value={commitMode} onChange={(e) => setCommitMode(e.target.value)}>
            <option value="">Automatic: commit and push if it has CI, else nothing</option>
            <option value="main">Commit its changes and push (to the branch it’s on)</option>
            <option value="branch">Commit to a branch of its own, push, open a pull request</option>
            <option value="off">Don’t commit</option>
          </select>
          <small className="hint">For Automations: only the files AI changed for that to-do go in one commit, named after the to-do and what it did, and linked from its ✅ line. Secrets (.env, keys, settings.local.json) never do.</small>
        </label>
      )}
      {editing && commitMode !== 'off' && (
        <label className="ws-check">
          <input type="checkbox" checked={reviewFirst} onChange={(e) => setReviewFirst(e.target.checked)} />
          <span>
            Wait for my review before pushing
            <small className="hint"> Changes are committed only in the project’s folder, and the to-do is marked For you. Look at them with Review changes under it, then approve to push, or comment on lines to send it back to AI. Work on other to-dos goes on meanwhile. Off: they’re pushed right away, and you can still review them at any time. Turning it off lets what’s still waiting go along with the next push.</small>
          </span>
        </label>
      )}
      {editing && (commitMode === '' || commitMode === 'main') && (
        <label className="ws-check">
          <input type="checkbox" checked={commitRest} onChange={(e) => setCommitRest(e.target.checked)} />
          <span>
            Commit other changes too
            <small className="hint"> Changes you made yourself, or that no to-do accounts for, get a commit of their own and are pushed as well. Not files that may hold secrets, not the work of to-dos that aren’t finished, and not when the project’s typecheck fails with them. Leave it off if you keep work in the folder that isn’t ready to share. Even when off, if a to-do’s commit only passes the typecheck with other changes, those are added and pushed with it.</small>
          </span>
        </label>
      )}
      {editing && (
        <fieldset className="ws-also-on">
          <legend>AI can also use</legend>
          {others.length ? (
            others.map((c) => (
              <label key={c.id} className="ws-check">
                <input type="checkbox" checked={alsoOn.includes(c.id)} onChange={(e) => setAlsoOn((l) => (e.target.checked ? [...l, c.id] : l.filter((x) => x !== c.id)))} />
                <span>
                  {c.name}
                  {c.online === false ? <small> (offline now)</small> : null}
                </span>
              </label>
            ))
          ) : (
            <p className="hint">No other computers yet.</p>
          )}
          <p className="hint">
            The project stays where it is. AI working on it can also run commands on these computers (run_on_computer). It asks you first in a terminal tab, and Automations can use them only with “Anything (commands too)”.{' '}
            <button type="button" className="text" onClick={onComputers}>
              Add a computer…
            </button>
          </p>
        </fieldset>
      )}
      {error && <p className="status">❌ {error}</p>}
      <div className="row">
        <button className="primary" type="submit" disabled={busy || !(clone.trim() || name.trim() || dir.trim())}>
          {editing ? (busy ? (moved ? 'Moving it…' : 'Saving…') : moved ? 'Move the project' : 'Save') : busy ? (clone ? 'Cloning…' : 'Making it…') : 'Make the project'}
        </button>
        <button type="button" className="text" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
