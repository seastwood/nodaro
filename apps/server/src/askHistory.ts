import type { Store } from './store'
import type { AskCite, AskSource } from './ask'
import type { BookRef } from './askBook'
import type { ModelVersion } from './models3d'
import { jobAskedAt } from './jobs'

/**
 * Ask conversations, kept
 * =======================
 *
 * Every question asked – about a note, a folder or all your notes – and its
 * answer are kept as a conversation (follow-ups added to it), apart from
 * the job list (which forgets old jobs). "Ask about this note" lists the
 * conversations about that note, to read again or carry on.
 */

export interface AskTurnSaved {
  question: string
  answer: string
  sources: AskSource[]
  /** each citation's line in its source, in order */
  cites?: AskCite[]
  /** what was read to answer it (sections, or notes) */
  read?: string[]
  /** the note each of `read` is from */
  readIds?: string[]
  /** notes it was made from that aren't among its sources (a model from a manual, a note's references) */
  uses?: string[]
  /** answered by the AI itself, not from the notes ("Anything" in the chat) */
  general?: boolean
  /** asked about the book in the note, not the note */
  book?: BookRef
  /** a change made to the note ("Edit"): its job, how many blocks changed, whether it was taken back */
  edit?: { job: string; changed: number; reverted?: boolean; changes?: { before: string; after: string }[] }
  /** a 3D model made in the chat ("make a 3D model of…"): shown there, to add to a note if you want it */
  model?: ChatModel
  at: number
}

/** A 3D model made in a chat: its job, and the model as built (the files are attachments). */
export interface ChatModel {
  job: string
  title: string
  maker: string
  script: string
  glb: string
  png: string | null
  version: ModelVersion
  /** the notes it was added to since */
  placed?: string[]
}

export interface Conversation {
  /** the first question's job id (follow-ups point to it) */
  id: string
  /** what it was asked about: one note, folders, or everything ('') */
  scope: string
  turns: AskTurnSaved[]
  createdAt: number
  updatedAt: number
}

function table(store: Store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS ask_history (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    turns TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS ask_history_scope ON ask_history (scope, updated_at)`)
  // when the chat was last read (answers since then are unread); chats kept before this count as read
  if (!seenColumn.has(store)) {
    const cols = store.db.prepare('PRAGMA table_info(ask_history)').all() as { name: string }[]
    if (!cols.some((c) => c.name === 'seen_at')) {
      store.db.exec('ALTER TABLE ask_history ADD COLUMN seen_at INTEGER NOT NULL DEFAULT 0')
      store.db.exec('UPDATE ask_history SET seen_at = updated_at')
    }
    seenColumn.add(store)
  }
}
const seenColumn = new WeakSet<Store>()

/** What a question was about, as a key: "note:<id>", "folders:<ids>", or "" for everything. */
export function scopeKey(input: Record<string, unknown>): string {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean).sort() : [])
  const notes = list(input.notes)
  if (notes.length === 1) return `note:${notes[0]}`
  if (notes.length) return `notes:${notes.join(',')}`
  const folders = list(input.folders)
  return folders.length ? `folders:${folders.join(',')}` : ''
}

/**
 * Keep a question and its answer: a new conversation, or the next turn of one. Not kept when it's
 * about an encrypted note, or one that was encrypted while it was being answered.
 */
export function saveTurn(store: Store, jobId: string, input: Record<string, unknown>, turn: AskTurnSaved) {
  if (store.namesEncrypted(JSON.stringify(input)) || store.namesEncrypted(JSON.stringify(turn), jobAskedAt())) return
  table(store)
  const id = typeof input.thread === 'string' && input.thread ? input.thread : jobId
  const row = store.db.prepare('SELECT turns FROM ask_history WHERE id = ?').get(id) as { turns: string } | undefined
  if (row) {
    const turns = JSON.parse(row.turns) as AskTurnSaved[]
    // asked again (Try again): the newer answer replaces the older
    const same = turns.findIndex((t) => t.question === turn.question)
    if (same >= 0 && same === turns.length - 1) turns[same] = turn
    else turns.push(turn)
    store.db.prepare('UPDATE ask_history SET turns = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(turns), turn.at, id)
  } else {
    store.db.prepare('INSERT INTO ask_history (id, scope, turns, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, scopeKey(input), JSON.stringify([turn]), turn.at, turn.at)
  }
}

export function listConversations(store: Store, scope: string, limit = 50): Conversation[] {
  table(store)
  const rows = store.db.prepare('SELECT * FROM ask_history WHERE scope = ? ORDER BY updated_at DESC LIMIT ?').all(scope, limit) as {
    id: string
    scope: string
    turns: string
    created_at: number
    updated_at: number
  }[]
  return rows.map((r) => ({ id: r.id, scope: r.scope, turns: JSON.parse(r.turns), createdAt: r.created_at, updatedAt: r.updated_at }))
}

/** Every chat, newest first, in brief: what it's about, its first question, how many questions, how many answers not read yet. */
export function listAllChats(store: Store, limit = 300): { id: string; scope: string; question: string; questions: number; unread: number; updatedAt: number }[] {
  table(store)
  const rows = store.db.prepare('SELECT id, scope, turns, updated_at, seen_at FROM ask_history ORDER BY updated_at DESC LIMIT ?').all(limit) as {
    id: string
    scope: string
    turns: string
    updated_at: number
    seen_at: number
  }[]
  return rows.map((r) => {
    const turns = JSON.parse(r.turns) as AskTurnSaved[]
    return { id: r.id, scope: r.scope, question: turns[0]?.question ?? '', questions: turns.length, unread: turns.filter((t) => t.at > r.seen_at).length, updatedAt: r.updated_at }
  })
}

/** The chat was read (on any device): its answers so far aren't unread any more. */
export function markChatSeen(store: Store, id: string) {
  table(store)
  store.db.prepare('UPDATE ask_history SET seen_at = MAX(seen_at, updated_at) WHERE id = ?').run(id)
}

/** An "Edit" in a chat taken back (or not): said on its turn, so the chat shows it. */
export function markEditReverted(store: Store, chatId: string, jobId: string, reverted: boolean) {
  table(store)
  const row = store.db.prepare('SELECT turns FROM ask_history WHERE id = ?').get(chatId) as { turns: string } | undefined
  if (!row) return
  const turns = JSON.parse(row.turns) as AskTurnSaved[]
  const t = turns.find((x) => x.edit?.job === jobId)
  if (!t?.edit) return
  t.edit.reverted = reverted
  store.db.prepare('UPDATE ask_history SET turns = ? WHERE id = ?').run(JSON.stringify(turns), chatId)
}

/** The 3D model a chat's job made (null: no such chat, or no such model in it). */
export function chatModel(store: Store, chatId: string, jobId: string): ChatModel | null {
  table(store)
  const row = store.db.prepare('SELECT turns FROM ask_history WHERE id = ?').get(chatId) as { turns: string } | undefined
  if (!row) return null
  return (JSON.parse(row.turns) as AskTurnSaved[]).find((t) => t.model?.job === jobId)?.model ?? null
}

/** A chat's 3D model was added to a note: said on its turn, so the chat shows where. */
export function markModelPlaced(store: Store, chatId: string, jobId: string, noteId: string) {
  table(store)
  const row = store.db.prepare('SELECT turns FROM ask_history WHERE id = ?').get(chatId) as { turns: string } | undefined
  if (!row) return
  const turns = JSON.parse(row.turns) as AskTurnSaved[]
  const m = turns.find((t) => t.model?.job === jobId)?.model
  if (!m) return
  m.placed = [...new Set([...(m.placed ?? []), noteId])]
  store.db.prepare('UPDATE ask_history SET turns = ? WHERE id = ?').run(JSON.stringify(turns), chatId)
}

/**
 * Notes that are encrypted now: the chats about just one of them go. In the others the first answer
 * that used one goes, with everything after it (follow-ups can repeat it). `jobs`: the jobs that
 * used them (an older turn says only which job made it). Runs at every save of an encrypted note,
 * so a chat is only read when it names one of them.
 */
export function forgetNotesInChats(store: Store, notes: ReadonlySet<string>, jobs: ReadonlySet<string> = new Set()) {
  if (!notes.size) return
  table(store)
  const wanted = [...notes, ...jobs]
  const rows = (
    wanted.length <= 20
      ? store.db.prepare(`SELECT id, scope, turns FROM ask_history WHERE ${wanted.map(() => 'instr(scope, ?) OR instr(turns, ?)').join(' OR ')}`).all(...wanted.flatMap((id) => [id, id]))
      : store.db.prepare('SELECT id, scope, turns FROM ask_history').all()
  ) as { id: string; scope: string; turns: string }[]
  const names = (v: unknown) => [...JSON.stringify(v ?? null).matchAll(/[a-z0-9]{8,64}/g)].some(([id]) => notes.has(id))
  for (const r of rows) {
    if (r.scope.startsWith('note:') && notes.has(r.scope.slice(5))) {
      deleteConversation(store, r.id)
      continue
    }
    const all = JSON.parse(r.turns) as AskTurnSaved[]
    const used = (t: AskTurnSaved) =>
      names([t.sources, t.uses, t.model?.placed]) || Boolean((t.model && jobs.has(t.model.job)) || (t.edit && jobs.has(t.edit.job)))
    const first = all.findIndex(used)
    const kept = first < 0 ? all : all.slice(0, first)
    if (!kept.length) {
      deleteConversation(store, r.id)
      continue
    }
    // looked at but not used: only the name of what was read (a title, a heading) goes
    let changed = kept.length < all.length
    for (const t of kept) {
      if (!t.readIds?.some((id) => notes.has(id))) continue
      const ids = t.readIds
      t.read = t.read?.filter((_, i) => !notes.has(ids[i]))
      t.readIds = ids.filter((id) => !notes.has(id))
      changed = true
    }
    if (changed) store.db.prepare('UPDATE ask_history SET turns = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(kept), kept[kept.length - 1].at, r.id)
  }
}

export function deleteConversation(store: Store, id: string) {
  table(store)
  store.db.prepare('DELETE FROM ask_history WHERE id = ?').run(id)
}

/** The notes "Ask about this note" also reads for a note (that it refers to). */
export function askRefs(store: Store, noteId: string): string[] {
  return store.getSetting<Record<string, string[]>>('askRefs')?.[noteId] ?? []
}

export function setAskRefs(store: Store, noteId: string, refs: string[]) {
  const all = { ...(store.getSetting<Record<string, string[]>>('askRefs') ?? {}) }
  const list = [...new Set(refs.filter((id) => id !== noteId))].slice(0, 8)
  if (list.length) all[noteId] = list
  else delete all[noteId]
  store.setSetting('askRefs', all)
}
