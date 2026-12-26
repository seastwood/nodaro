import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import type { ModelInfo } from '../lib/agents'

/** More models than this get a search box: a plain menu of hundreds (OpenRouter, say) can't be used, least of all on a phone. */
export const SEARCH_FROM = 15
/** rows drawn at once */
const SHOWN = 60

const size = (n: number) => (n >= 1_000_000 ? `${Math.round(n / 100_000) / 10}M` : `${Math.round(n / 1000)}k`)
const reads = (m: ModelInfo) =>
  [m.vision === true ? 'reads images' : m.vision === false ? 'text only' : '', m.tools === true ? 'calls tools' : m.tools === false ? 'no tools' : '', m.context ? `${size(m.context)} context` : ''].filter(Boolean).join(' · ')

/** The models with every word of the search in their name or details, in the server's order – but one named exactly that comes first (not its "-pro"). */
export function findModels(models: ModelInfo[], query: string): ModelInfo[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return models
  const found = models.filter((m) => {
    const text = `${m.id} ${m.detail} ${reads(m)}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
  const name = query.trim().toLowerCase()
  const exact = (m: ModelInfo) => {
    const id = m.id.toLowerCase()
    return id === name ? 2 : id.slice(id.lastIndexOf('/') + 1) === name ? 1 : 0
  }
  return found.sort((a, b) => exact(b) - exact(a))
}

/** Choose from a long list of models: a button with the chosen one, which opens a search box and the matches. */
export function ModelPicker({ models, value, onPick, onType, placeholder = 'Choose a model…' }: { models: ModelInfo[]; value: string; placeholder?: string; onPick: (m: ModelInfo) => void; onType: () => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (open) search.current?.focus()
  }, [open])
  const close = () => {
    setOpen(false)
    setQuery('')
    // (it's hidden, not gone, while the list is open)
    requestAnimationFrame(() => button.current?.focus())
  }
  const pick = (m: ModelInfo) => {
    onPick(m)
    close()
  }
  const found = findModels(models, query)
  const missing = value && !models.some((m) => m.id === value)
  return (
    <div
      className="model-picker"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        // only the list closes, not Settings
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
    >
      <button ref={button} type="button" className="model-picked" hidden={open} aria-expanded={open} aria-label={value ? `Model: ${value}. Change it` : placeholder.replace('…', '')} onClick={() => setOpen(true)}>
        <span>{value ? `${value}${missing ? ' (not found on the server)' : ''}` : placeholder}</span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <>
          <div className="model-search">
            <Search size={16} />
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                e.preventDefault()
                // (an empty search has no best match to take)
                if (query.trim() && found[0]) pick(found[0])
              }}
              placeholder={`Search ${models.length} models`}
              aria-label="Search models"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <button type="button" className="link" onClick={close}>
              Cancel
            </button>
          </div>
          <ul className="model-list" aria-label="Models">
            {found.slice(0, SHOWN).map((m) => (
              <li key={m.id}>
                <button type="button" aria-pressed={m.id === value} onClick={() => pick(m)}>
                  {m.id}
                  <small>{[m.detail, reads(m)].filter(Boolean).join(' · ')}</small>
                </button>
              </li>
            ))}
          </ul>
          <span className="hint" role="status">
            {!found.length ? 'No model matches. ' : found.length > SHOWN ? `The first ${SHOWN} of ${found.length}: type to narrow it down. ` : ''}
            <button type="button" className="link" onClick={onType}>
              Type a model name
            </button>
          </span>
        </>
      )}
    </div>
  )
}
