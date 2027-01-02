import crypto from 'node:crypto'
import { readModelName, type JobChoice, type JobKind } from '@nodaro/core'
import { CODEX_MODELS, isCodexModel } from './codingAgents'
import { AutomationError, CLAUDE_MODELS, type Automation, type ClaudeModel, type Engine } from './automations'

/**
 * Who does what
 * =============
 *
 * A project's kinds of job, each with the AI and model that does it, and the one that steps in when that's at its
 * limit. You say on a to-do which kind it is. Automations still say when to run and what they may do: a run for a
 * to-do with a kind only takes the AI and model from the kind (asChoice), and never saves them on the automation.
 * A to-do without one (or whose kind is gone) is "everything else": the automation's own AI.
 */
export const MAX_KINDS = 12

const engineName = (a: string) => a || 'claude'

/** The list as it's saved. An AI is checked when it's chosen, not when another line is edited (it may be gone by then). */
export function cleanKinds(input: unknown, before: JobKind[], engines: Engine[]): JobKind[] {
  if (!Array.isArray(input)) throw new AutomationError(400, 'Give the list of kinds.')
  if (input.length > MAX_KINDS) throw new AutomationError(400, `Keep it to ${MAX_KINDS} kinds: every to-do’s menu shows them all.`)
  const out: JobKind[] = []
  for (const raw of input as Partial<JobKind>[]) {
    const old = before.find((k) => k.id === raw?.id)
    const name = String(raw?.name ?? '').trim().slice(0, 40)
    if (!name) throw new AutomationError(400, 'Name each kind of job.')
    if (out.some((k) => k.name.toLowerCase() === name.toLowerCase())) throw new AutomationError(400, `There’s already a kind called “${name}”.`)
    const choice = (c: Partial<JobChoice> | null | undefined, was: JobChoice | null | undefined): JobChoice => {
      const engine = engineName(String(c?.engine ?? ''))
      const model = String(c?.model ?? '').trim()
      if (was && was.engine === engine && was.model === model) return was
      const own = engines.find((e) => e.id === engine)
      if (engine !== 'claude' && engine !== 'codex' && !own) throw new AutomationError(400, 'That AI agent isn’t one of yours that can run to-dos.')
      if (own?.kind === 'anthropic' && !own.limitUsd) throw new AutomationError(400, `Give ${own.name} a monthly limit in Settings › AI agents first.`)
      if (engine === 'claude' || own?.kind === 'anthropic') {
        if (!CLAUDE_MODELS.includes(model as ClaudeModel)) throw new AutomationError(400, 'Choose Fable, Opus, Sonnet or Haiku (or Auto).')
        return { engine, model }
      }
      if (engine === 'codex') {
        if (!isCodexModel(model)) throw new AutomationError(400, 'That doesn’t look like a Codex model’s name.')
        return { engine, model }
      }
      // (Ollama has the one model it's set to)
      if (own?.kind !== 'openai') return { engine, model: '' }
      if (model && !readModelName(model)) throw new AutomationError(400, 'That doesn’t look like a model’s name.')
      return { engine, model }
    }
    out.push({
      id: old?.id ?? crypto.randomBytes(5).toString('hex'),
      name,
      about: String(raw.about ?? '').trim().slice(0, 200),
      first: choice(raw.first, old?.first),
      backup: raw.backup ? choice(raw.backup, old?.backup) : null,
    })
  }
  return out
}

/**
 * The automation as it runs a to-do of a kind: the same one (permission, prompt, effort…), with that AI and model.
 * "Auto" on the automation's own AI keeps its model.
 */
export function asChoice(saved: Automation, choice: JobChoice, engines: Engine[], stand: { kind: boolean; switched: boolean; backup: boolean }): Automation {
  const engine = engineName(choice.engine)
  const base = engineName(saved.engine)
  const own = engines.find((e) => e.id === engine)
  const claude = engine === 'claude' || own?.kind === 'anthropic'
  const wasClaude = base === 'claude' || engines.find((e) => e.id === base)?.kind === 'anthropic'
  const same = engine === base
  const a: Automation = { ...saved, engine, autoModel: false, switchAtLimit: stand.backup, stand: { base, kind: stand.kind, switched: stand.switched } }
  if (claude) a.model = (choice.model as ClaudeModel) || (wasClaude ? saved.model : '')
  else if (engine === 'codex') {
    a.codexModel = choice.model || (same ? saved.codexModel : '')
    a.models = [...(same ? (saved.models ?? []) : []), ...CODEX_MODELS]
    if (choice.model && !a.models.some((m) => m.id === choice.model)) a.models.push({ id: choice.model, size: 'medium' })
  } else {
    a.models = same ? [...(saved.models ?? [])] : []
    if (choice.model && !a.models.some((m) => m.id === choice.model)) a.models.push({ id: choice.model, size: 'medium' })
    a.engineModel = choice.model || (same ? saved.engineModel : '')
  }
  return a
}
