import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { ListedModel, ModelSize } from '@nodaro/core'
import { agentsApi, type ModelInfo } from '../../lib/agents'
import { wapi } from '../../lib/workspaceApi'
import { ModelPicker } from '../ModelPicker'

const SIZES: Record<ModelSize, string> = { strong: 'Strong', medium: 'Medium', small: 'Small' }

/**
 * An automation on a provider with many models (OpenRouter, LM Studio, vLLM…): the few its to-dos may run on, each
 * marked by how strong it is, and the one for everything on Auto. A model is tried on the server before it's added.
 */
export function EngineModels({
  engine,
  models,
  main,
  onChange,
}: {
  engine: { id: string; name: string; model: string; paid?: boolean }
  models: ListedModel[]
  main: string
  onChange: (p: { models?: ListedModel[]; engineModel?: string }) => void
}) {
  const [all, setAll] = useState<ModelInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [trying, setTrying] = useState<string | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    agentsApi.models({ id: engine.id }).then(
      (r) => {
        if (gone) return
        setAll(r.models)
        // (no list: a name can be typed)
        if (!r.models.length) setTyped('')
        if (r.error) setError(r.error)
      },
      (e: Error) => {
        if (gone) return
        setTyped('')
        setError(e.message)
      },
    )
    return () => {
      gone = true
    }
  }, [engine.id])
  const add = (id: string) => {
    if (!id || trying || models.some((m) => m.id === id)) return
    setTrying(id)
    setError(null)
    wapi<{ ok: boolean; message: string }>('POST', '/api/automations/check-model', { engine: engine.id, model: id })
      .then(
        (r) => {
          if (!r.ok) return setError(r.message)
          onChange({ models: [...models, { id, size: 'medium' }] })
          setTyped((t) => (t === null ? null : ''))
        },
        (e: Error) => setError(e.message),
      )
      .finally(() => setTrying(null))
  }
  // those that can't call tools can't do a to-do
  const left = all?.filter((m) => m.tools !== false && !models.some((x) => x.id === m.id)) ?? []
  return (
    <div className="ws-models">
      {engine.paid && (
        <small>
          ⚠ Your to-dos, their notes and the project’s code are sent to {engine.name} and to the company behind the model, and each run costs money. Give it a key with a spending limit of its own: Nodaro’s monthly limit doesn’t count these runs. A run allowed to do anything can also read that key.
        </small>
      )}
      <label>
        Model for planning and to-dos on Auto
        <select value={models.some((m) => m.id === main) ? main : ''} onChange={(e) => onChange({ engineModel: e.target.value })}>
          <option value="">{engine.model} (from Settings)</option>
          {models
            .filter((m) => m.id !== engine.model)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
              </option>
            ))}
        </select>
      </label>
      <span>Models a to-do may use{models.length ? '' : ': none yet, so every to-do runs on the one above'}</span>
      {models.length > 0 && (
        <ul>
          {models.map((m) => (
            <li key={m.id}>
              <span>{m.id}</span>
              <select value={m.size} aria-label={`How strong ${m.id} is`} onChange={(e) => onChange({ models: models.map((x) => (x.id === m.id ? { ...x, size: e.target.value as ModelSize } : x)) })}>
                {(Object.keys(SIZES) as ModelSize[]).map((s) => (
                  <option key={s} value={s}>
                    {SIZES[s]}
                  </option>
                ))}
              </select>
              <button type="button" className="icon" aria-label={`Remove ${m.id}`} title="Take it off the list" onClick={() => onChange({ models: models.filter((x) => x.id !== m.id), ...(main === m.id ? { engineModel: '' } : {}) })}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {trying ? (
        <span role="status">Trying {trying}: does it call tools? A model that has to load first can take a minute or two…</span>
      ) : typed !== null ? (
        <div className="ws-models-type">
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              // (not the whole form)
              e.preventDefault()
              add(typed.trim())
            }}
            placeholder="The model’s exact name"
            aria-label="Model to add"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button type="button" disabled={!typed.trim()} onClick={() => add(typed.trim())}>
            Add
          </button>
          {left.length > 0 && (
            <button type="button" className="link" onClick={() => setTyped(null)}>
              Show the list
            </button>
          )}
        </div>
      ) : all ? (
        <ModelPicker models={left} value="" placeholder="Add a model…" onPick={(m) => add(m.id)} onType={() => setTyped('')} />
      ) : (
        <span role="status">Getting the list of models…</span>
      )}
      {error && <small role="alert">❌ {error}</small>}
      <small>These are the choices in a to-do’s menu. With “Let AI choose” on, the plan gives strong ones the hard to-dos and small ones the trivial ones, and a to-do one doesn’t finish is tried once more on the next stronger. Strong ones think longest. “Review before it commits” is skipped on small ones.</small>
    </div>
  )
}
