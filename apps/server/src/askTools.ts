/**
 * Ask chooses its own route: tools picked by the AI, word rules and commands as the fallback
 *
 * A chat message is routed in three ways, cheapest first:
 * 1. Commands typed by you: "/3d …", "/todo …", "/ask …" (always obeyed – for small models).
 * 2. Word rules (asksFor3dModel, in the web app): "make a 3D model of…" goes to the 3D builder
 *    straight away, with no AI request.
 * 3. Tool calling: a message that reads like a request (not a question) is offered to the "Ask your
 *    notes" AI with the tools below, when that AI can call tools (Ollama models with "tools" in their
 *    capabilities – Qwen3-Coder, gpt-oss, Qwen3 32B – and Claude). It calls one, or none (answered as
 *    usual). A model that can't call tools is never asked: the word rules stand.
 * Questions skip step 3, so they cost no extra request.
 */
import { FROM_NOTES, WORKSPACE_DOC, chatCommand, folderRules, getContent, listFolders, noteDocName, noteReadOnly, readsLikeRequest } from '@reconnotes/core'
import type { Ai } from './ai'
import type { ToolSpec } from './agents'
import type { Jobs } from './jobs'
import type { SyncEngine } from './sync'
import type { Store } from './store'
import { markdownToNodes } from './importNotes'
import { snapshotNow } from './versions'
import { refreshMeta } from './aiTaskWrite'
import { log } from './log'

export const MAKE_3D: ToolSpec = {
  name: 'make_3d_model',
  description: 'Make a 3D model of a physical object (something to 3D print, a CAD part, an STL). Only when the message asks you to make, design or build a 3D model or a printable object.',
  parameters: { type: 'object', properties: { request: { type: 'string', description: 'What to make, in the user’s words, with any sizes they gave.' } }, required: ['request'] },
}
export const ADD_TODO: ToolSpec = {
  name: 'add_todo',
  description: 'Add a to-do (a checkbox item) to the end of the note this chat is about. Only when the message asks to add a to-do, task or reminder.',
  parameters: { type: 'object', properties: { text: { type: 'string', description: 'The to-do, short, as the user would write it.' } }, required: ['text'] },
}

/** What the AI is asked when picking a tool: short, so it costs little. */
export function toolPrompt(question: string, history: { question: string; answer: string }[]): string {
  const earlier = history.slice(-3).map((h) => `User: ${h.question.slice(0, 300)}\nAssistant: ${h.answer.slice(0, 300)}`).join('\n')
  return `You are the assistant in a notes app. Decide whether this chat message asks you to take one of the actions in your tools. Call a tool only when the message clearly asks for that action. For anything else (a question, a summary, a list, advice, writing text) call no tool and reply with only the word: answer.
${earlier ? `\nEarlier in this chat:\n${earlier}\n` : ''}
Message: ${question}`
}

export type ChatRoute =
  | { kind: 'answer'; question: string }
  | { kind: 'model3d'; request: string; by: string }
  | { kind: 'todo'; text: string; by: string }

/** Where a chat message goes: a command, else the AI's choice of tool (if it reads like a request), else an answer. */
export async function chooseRoute(ai: Pick<Ai, 'pickTool'>, question: string, o: { noteChat: boolean; history: { question: string; answer: string }[] }): Promise<ChatRoute> {
  const cmd = chatCommand(question)
  if (cmd?.command === 'ask') return { kind: 'answer', question: cmd.rest || question }
  if (cmd?.command === '3d' && cmd.rest) return { kind: 'model3d', request: cmd.rest, by: 'command' }
  if (cmd?.command === 'todo' && cmd.rest && o.noteChat) return { kind: 'todo', text: cmd.rest, by: 'command' }
  if (cmd || !readsLikeRequest(question)) return { kind: 'answer', question }
  const pick = await ai.pickTool(toolPrompt(question, o.history), o.noteChat ? [MAKE_3D, ADD_TODO] : [MAKE_3D])
  const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
  if (pick?.name === MAKE_3D.name) return { kind: 'model3d', request: text(pick.args.request) || question, by: pick.agent }
  if (pick?.name === ADD_TODO.name && o.noteChat && text(pick.args.text)) return { kind: 'todo', text: text(pick.args.text).slice(0, 500), by: pick.agent }
  return { kind: 'answer', question }
}

/** A to-do added to the end of a note (from the chat about it). Returns the note's title. */
export async function addTodo(store: Store, sync: SyncEngine, noteId: string, text: string): Promise<string> {
  const meta = sync.noteMeta().get(noteId)
  if (!meta) throw new Error('That note isn’t there any more.')
  if (noteReadOnly(meta, folderRules(listFolders(sync.getDoc(WORKSPACE_DOC)!))).readOnly) throw new Error(`“${meta.title || 'Untitled'}” is read only, so I couldn’t add the to-do.`)
  const docName = noteDocName(noteId)
  const before = sync.getDoc(docName)
  if (before) snapshotNow(store, docName, before, 'Before a to-do was added from the chat')
  const line = `- [ ] ${text.replace(/\s+/g, ' ').trim()}`
  await sync.change(docName, (doc) => {
    const root = getContent(doc)
    root.insert(root.length, markdownToNodes(line, { attach: () => null, noteFor: () => null }))
  })
  await refreshMeta({ sync }, noteId, true)
  return meta.title || 'Untitled'
}

/** A 3D model asked for in a chat, made by its own job (as the web app does for "make a 3D model of…"). Returns that job's id. */
export function handToModel3d(jobs: Jobs, askJob: { id: string; input: Record<string, unknown>; device?: string | null }, request: string, history: { question: string; answer: string; sources?: string[] }[]): string {
  const ids = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((x) => /^[a-z0-9]{8,64}$/.test(x)) : [])
  const input = askJob.input
  const notes = ids(input.notes)
  const folders = ids(input.folders)
  const unlocked = ids(input.unlocked)
  const question = String(input.question ?? request)
  // the notes it's about: this note, or those the chat's answers came from
  const fromChat = [...new Set(history.flatMap((h) => h.sources ?? []).reverse())]
  const list = notes.length ? notes : fromChat
  const fromNotes = FROM_NOTES.test(question)
  const about = list.length && (fromNotes || history.some((h) => h.sources?.length)) ? { notes: list.slice(0, 8), unlocked } : fromNotes ? { notes: [], unlocked, search: { folders } } : null
  const thread = typeof input.thread === 'string' && input.thread ? input.thread : askJob.id
  const job = jobs.submit({
    kind: 'model3d',
    title: request.slice(0, 60),
    noteId: null,
    input: { chat: true, question, request, notes, folders, unlocked, thread, ...(history.length ? { history: history.slice(-6) } : {}), ...(about ? { about } : {}) },
    device: askJob.device ?? null,
  })
  log.info(`a chat message went to the 3D builder (job ${job.id})`)
  return job.id
}
