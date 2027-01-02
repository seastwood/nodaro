import { useState } from 'react'
import { Pencil, Plus, Trash2, Users } from 'lucide-react'
import type { JobChoice, JobKind, ListedModel } from '@nodaro/core'
import { wapi } from '../../lib/workspaceApi'
import type { EngineChoice } from './AutomationsPanel'

/**
 * "Who does what" (server: jobKinds.ts): a project's kinds of job, each with its AI and model and the one that steps
 * in at a limit. A to-do says which kind it is in its menu; the rest go to the automation that takes the to-dos.
 */
const CLAUDE_CHOICES = ['fable', 'opus', 'sonnet', 'haiku']
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const aiName = (engine: string, engines: EngineChoice[]) => (engine === 'claude' ? 'Claude' : engine === 'codex' ? 'Codex' : (engines.find((e) => e.id === engine)?.name ?? 'an AI that’s gone'))
export const choiceName = (c: JobChoice, engines: EngineChoice[]) => `${aiName(c.engine, engines)}${c.model ? ` ${engines.find((e) => e.id === c.engine)?.kind === 'anthropic' || c.engine === 'claude' ? cap(c.model) : c.model}` : ''}`

function Choice({ label, value, engines, codexModels, onChange }: { label: string; value: JobChoice; engines: EngineChoice[]; codexModels: string[]; onChange: (c: JobChoice) => void }) {
  const own = engines.find((e) => e.id === value.engine)
  const claude = value.engine === 'claude' || own?.kind === 'anthropic'
  return (
    <>
      <label>
        {label}
        <select value={value.engine} onChange={(e) => onChange({ engine: e.target.value, model: '' })}>
          <option value="claude">Claude</option>
          <option value="codex">Codex</option>
          {engines.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
          {!own && value.engine !== 'claude' && value.engine !== 'codex' && <option value={value.engine}>An AI that’s gone</option>}
        </select>
      </label>
      {claude && (
        <label>
          Model
          <select value={value.model} onChange={(e) => onChange({ ...value, model: e.target.value })}>
            <option value="">Auto</option>
            {CLAUDE_CHOICES.map((m) => (
              <option key={m} value={m}>
                {cap(m)}
              </option>
            ))}
          </select>
        </label>
      )}
      {(value.engine === 'codex' || own?.kind === 'openai') && (
        <label>
          Model
          <input value={value.model} onChange={(e) => onChange({ ...value, model: e.target.value })} placeholder="Auto" list={value.engine === 'codex' ? 'job-codex-models' : undefined} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        </label>
      )}
      {value.engine === 'codex' && (
        <datalist id="job-codex-models">
          {codexModels.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      )}
    </>
  )
}

export function WhoDoesWhat({ project, kinds, rest, engines, codexModels, onChanged }: {
  project: string
  kinds: JobKind[]
  /** who does everything else, in words */
  rest: string
  engines: EngineChoice[]
  codexModels: string[]
  onChanged: () => void
}) {
  // the line being changed (id '': a new one)
  const [editing, setEditing] = useState<JobKind | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = (list: JobKind[]) => {
    setBusy(true)
    return wapi('PUT', `/api/projects/${project}/job-kinds`, { kinds: list })
      .then(
        () => (setEditing(null), setError(null), onChanged()),
        (e: Error) => setError(e.message),
      )
      .finally(() => setBusy(false))
  }
  const set = (p: Partial<JobKind>) => setEditing((k) => k && { ...k, ...p })
  return (
    <div className="ws-auto-item ws-jobs-kinds">
      <div className="ws-auto-head">
        <Users size={14} />
        <strong>Who does what</strong>
      </div>
      <p className="hint">Give a kind of job its own AI and model, then choose the kind in a to-do’s menu. That AI receives the notes and code it works on.</p>
      <ul>
        <li>
          <span>
            <b>Everything else</b>
            <small>{rest}</small>
          </span>
        </li>
        {kinds.map((k) => (
          <li key={k.id}>
            <span title={k.about}>
              <b>{k.name}</b>
              <small>
                {choiceName(k.first, engines)}
                {k.backup ? `; at its limit: ${choiceName(k.backup, engines)}` : '; waits at its limit'}
              </small>
            </span>
            <button className="icon" aria-label={`Edit ${k.name}`} onClick={() => (setError(null), setEditing(k))}>
              <Pencil size={13} />
            </button>
            <button className="icon" aria-label={`Delete ${k.name}`} disabled={busy} onClick={() => confirm(`Delete “${k.name}”? Its to-dos count as everything else.`) && void save(kinds.filter((x) => x.id !== k.id))}>
              <Trash2 size={13} />
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="ws-tree-note">❌ {error}</p>}
      {editing ? (
        <form
          className="ws-auto-edit"
          onSubmit={(e) => {
            e.preventDefault()
            void save(editing.id ? kinds.map((k) => (k.id === editing.id ? editing : k)) : [...kinds, editing])
          }}
        >
          <label>
            Kind of job
            <input value={editing.name} onChange={(e) => set({ name: e.target.value })} placeholder="3D models" maxLength={40} required />
          </label>
          <label>
            What belongs to it
            <input value={editing.about} onChange={(e) => set({ about: e.target.value })} placeholder="Making and changing 3D models" maxLength={200} />
          </label>
          <Choice label="First choice" value={editing.first} engines={engines} codexModels={codexModels} onChange={(first) => set({ first })} />
          <label className="ws-check">
            <input type="checkbox" checked={Boolean(editing.backup)} onChange={(e) => set({ backup: e.target.checked ? { engine: editing.first.engine === 'codex' ? 'claude' : 'codex', model: '' } : null })} />
            <span>Use another AI when that’s at its limit</span>
          </label>
          {editing.backup && <Choice label="Then" value={editing.backup} engines={engines} codexModels={codexModels} onChange={(backup) => set({ backup })} />}
          <div className="ws-auto-actions">
            <button type="submit" disabled={busy}>
              Save
            </button>
            <button type="button" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="ws-auto-actions">
          <button onClick={() => (setError(null), setEditing({ id: '', name: '', about: '', first: { engine: 'claude', model: '' }, backup: null }))}>
            <Plus size={13} /> Add a kind of job
          </button>
        </div>
      )}
    </div>
  )
}
