// The Ask chat (AskChat.tsx): every chat, grouped and searchable, and the New chat menu.
import { row as rowKeys } from '../lib/keyboardNav'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpDown, MessagesSquare, ChevronLeft, FileText, Folder, Library, Loader2, MessageCircleQuestion, Search, SquarePen, Trash2, X } from 'lucide-react'
import { isFinished, useJobs, type Job } from '../lib/jobs'
import { safeLocalGet, safeLocalSet, useStore } from '../lib/store'
import { chatList, forgetChat, refreshChats, type ChatBrief } from '../lib/chatList'
import { useWorkspace } from '../lib/workspace'
import { ALL_NOTES, askChat, chatKey, closeAskChat, openChatAt, stopBrowsing, type AskChatTarget } from '../lib/askChat'
import { Popover } from './Popover'
import { when } from './AskHistory'

/** how the list of chats is sorted (kept on this device) */
const CHAT_SORT = 'nodaro.chatSort'
type ChatSort = 'subject' | 'recent' | 'oldest' | 'unread'

/**
 * "New chat": about the same thing as this one, or – when another note is open now – about that
 * note, its folder, or all your notes.
 */
export function NewChatMenu({
  target,
  current,
  onDone,
  onSame,
}: {
  target: AskChatTarget | null
  current: { noteId: string; title: string; folderId: string | null } | null
  onDone: () => void
  /** a new chat about the same thing as the one open */
  onSame?: () => void
}) {
  const ws = useWorkspace()
  const folder = current?.folderId ? ws.folders.find((f) => f.id === current.folderId) : undefined
  const options: { key: string; t: AskChatTarget; icon: ReactNode; label: string }[] = []
  const add = (t: AskChatTarget, icon: ReactNode, label: string) => {
    if (!options.some((o) => o.key === chatKey(t))) options.push({ key: chatKey(t), t, icon, label })
  }
  if (target) add(target, <SquarePen size={15} />, `New chat about ${target.all ? 'all your notes' : `“${target.title || 'Untitled'}”`}`)
  if (current) add({ noteId: current.noteId, title: current.title }, <FileText size={15} />, `About this note – “${current.title || 'Untitled'}”`)
  if (folder) add({ folderId: folder.id, title: folder.name }, <Folder size={15} />, `About its folder – ${folder.name}`)
  add(ALL_NOTES, <Library size={15} />, 'About all your notes')
  return (
    <>
      {options.map((o) => (
        <button
          key={o.key}
          onClick={() => {
            onDone()
            if (target && o.key === chatKey(target) && onSame) onSame()
            else openChatAt(o.t, null)
          }}
        >
          {o.icon} {o.label}
        </button>
      ))}
    </>
  )
}

/** A chat's subject from what it was asked about ("note:<id>", "folders:<id>", "" for all). Null: several notes or folders. */
function subjectOf(scope: string, names: { note: (id: string) => string | null; folder: (id: string) => string | null }): AskChatTarget | null {
  if (!scope) return ALL_NOTES
  const [kind, rest] = [scope.slice(0, scope.indexOf(':')), scope.slice(scope.indexOf(':') + 1)]
  if (kind === 'note') return { noteId: rest, title: names.note(rest) ?? 'A deleted note' }
  if (kind === 'folders' && !rest.includes(',')) return { folderId: rest, title: names.folder(rest) ?? 'A deleted folder' }
  return null
}

/**
 * Every chat, newest first, grouped by what it's about – all your notes, each folder, each note
 * (the open note's first) – with a search. Any of them opens, whatever note is open.
 */
export function ChatBrowser({ docked, current }: { docked: boolean; current: { noteId: string; title: string; folderId: string | null } | null }) {
  const ws = useWorkspace()
  const jobs = useJobs((s) => s.jobs)
  const list = useStore(chatList, (s) => s.list)
  const error = useStore(chatList, (s) => s.error)
  const [query, setQuery] = useState('')
  const target = useStore(askChat, (s) => s.target)
  useEffect(() => void refreshChats(), [])
  const names = useMemo(
    () => ({
      note: (id: string) => {
        const n = ws.allNotes.find((x) => x.id === id)
        return n && !n.trashedAt ? n.title || 'Untitled' : null
      },
      folder: (id: string) => {
        const f = ws.folders.find((x) => x.id === id)
        return f && !f.trashedAt ? f.name : null
      },
    }),
    [ws.allNotes, ws.folders],
  )
  // chats with a question being answered that aren't kept yet (a first question)
  const busy = jobs.filter((j) => j.kind === 'ask' && !isFinished(j))
  const busyIds = new Set(busy.map((j) => (typeof j.input.thread === 'string' && j.input.thread ? j.input.thread : j.id)))
  const scopeOfJob = (j: Job) => {
    const notes = Array.isArray(j.input.notes) ? j.input.notes.map(String) : []
    const folders = Array.isArray(j.input.folders) ? j.input.folders.map(String) : []
    return notes.length === 1 ? `note:${notes[0]}` : notes.length ? `notes:${notes.join(',')}` : folders.length ? `folders:${[...folders].sort().join(',')}` : ''
  }
  const all: ChatBrief[] = [
    ...busy
      .filter((j) => !(typeof j.input.thread === 'string' && j.input.thread) && !list?.some((c) => c.id === j.id))
      .map((j) => ({ id: j.id, scope: scopeOfJob(j), question: String(j.input.question), questions: 1, unread: 0, updatedAt: j.createdAt })),
    ...(list ?? []),
  ]
  const q = query.trim().toLowerCase()
  const groups = new Map<string, { subject: AskChatTarget; chats: ChatBrief[]; newest: number }>()
  for (const c of all) {
    const subject = subjectOf(c.scope, names)
    if (!subject) continue
    if (q && !c.question.toLowerCase().includes(q) && !subject.title.toLowerCase().includes(q)) continue
    const key = chatKey(subject)
    const g = groups.get(key) ?? { subject, chats: [], newest: 0 }
    g.chats.push(c)
    g.newest = Math.max(g.newest, c.updatedAt)
    groups.set(key, g)
  }
  const first = current ? `note:${current.noteId}` : null
  const ordered = [...groups.entries()].sort(([ka, a], [kb, b]) => Number(kb === first) - Number(ka === first) || b.newest - a.newest)
  // or one list by date, each chat with what it's about
  const [sort, setSortState] = useState<ChatSort>(() => safeLocalGet<ChatSort>(CHAT_SORT, 'subject'))
  const setSort = (v: ChatSort) => {
    setSortState(v)
    safeLocalSet(CHAT_SORT, v)
  }
  const flat = [...groups.values()]
    .flatMap((g) => g.chats.map((c) => ({ c, subject: g.subject })))
    .sort((a, b) =>
      sort === 'oldest'
        ? a.c.updatedAt - b.c.updatedAt
        : sort === 'unread'
          ? Number(b.c.unread > 0) - Number(a.c.unread > 0) || b.c.updatedAt - a.c.updatedAt
          : b.c.updatedAt - a.c.updatedAt,
    )
  const remove = forgetChat
  const newBtn = useRef<HTMLButtonElement>(null)
  const [newMenu, setNewMenu] = useState(false)
  const icon = (t: AskChatTarget) => (t.all ? <Library size={14} /> : t.folderId ? <Folder size={14} /> : <FileText size={14} />)

  const row = (c: ChatBrief, subject: AskChatTarget, withSubject: boolean) => {
    const answering = busyIds.has(c.id)
    return (
      <div key={c.id} {...rowKeys('item', { role: 'row', label: [c.question, withSubject && (subject.all ? 'All your notes' : subject.title), answering ? 'answering' : when(c.updatedAt), c.unread > 0 && `${c.unread} new answer${c.unread === 1 ? '' : 's'}`].filter(Boolean).join(', ') })} className={`ask-chat-row${c.unread ? ' unread' : ''}`} onClick={() => openChatAt(subject, c.id)}>
        <div className="ask-chat-row-text" role="gridcell">
          <div className="ask-chat-row-top">
            <span className="ask-chat-row-q">{c.question}</span>
            <span className="ask-chat-row-time">{answering ? <Loader2 size={12} className="spin" /> : when(c.updatedAt)}</span>
          </div>
          <div className="ask-chat-row-bottom">
            <span className="ask-chat-row-about">
              {answering ? (
                'Answering…'
              ) : withSubject ? (
                <>
                  {icon(subject)} <span className="ask-chat-row-subject">{subject.all ? 'All your notes' : subject.title}</span>
                </>
              ) : c.questions > 1 ? (
                `${c.questions} questions`
              ) : (
                ''
              )}
            </span>
            {!answering && (
              <button
                className="icon ask-chat-row-delete"
                aria-label="Delete this chat"
                title="Delete this chat"
                onClick={(e) => {
                  e.stopPropagation()
                  if (confirm('Delete this chat?')) remove(c.id)
                }}
              >
                <Trash2 size={14} />
              </button>
            )}
            {c.unread > 0 && (
              <span className="ask-unread" aria-label={`${c.unread} new answer${c.unread === 1 ? '' : 's'}`} title={`${c.unread} new answer${c.unread === 1 ? '' : 's'}`}>
                {c.unread}
              </span>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={`ask-chat ask-browser${docked ? ' docked' : ''}`} role={docked ? 'complementary' : 'dialog'} aria-label="Chats">
      <header className="ask-chat-head">
        {target ? (
          <button className="icon" onClick={stopBrowsing} aria-label="Back to the chat" title="Back to the chat">
            <ChevronLeft size={22} />
          </button>
        ) : (
          <button className="icon" onClick={closeAskChat} aria-label="Close" title="Close">
            <X size={19} />
          </button>
        )}
        <div className="ask-chat-title static">
          <span className="ask-chat-kicker">
            <MessagesSquare size={13} /> Ask
          </span>
          <span className="ask-chat-name">All chats</span>
        </div>
        <button ref={newBtn} className="icon" aria-label="New chat" title="New chat" onClick={() => setNewMenu((v) => !v)}>
          <SquarePen size={19} />
        </button>
        {newMenu && (
          <Popover anchorRef={newBtn} align="right" onClose={() => setNewMenu(false)}>
            <NewChatMenu target={null} current={current} onDone={() => setNewMenu(false)} />
          </Popover>
        )}
        {target && (
          <button className="icon" onClick={closeAskChat} aria-label="Close the chat" title="Close the chat">
            <X size={19} />
          </button>
        )}
      </header>
      <div className="ask-browser-tools">
        <div className="ask-browser-search">
          <Search size={15} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chats" aria-label="Search chats" />
        </div>
        <label className="ask-browser-sort" title="Sort the chats">
          <ArrowUpDown size={14} />
          <select value={sort} onChange={(e) => setSort(e.target.value as ChatSort)} aria-label="Sort the chats">
            <option value="subject">By subject</option>
            <option value="recent">Most recent</option>
            <option value="oldest">Oldest</option>
            <option value="unread">Unread first</option>
          </select>
        </label>
      </div>
      <div className="ask-chat-body">
        {list === null && <Loader2 size={18} className="spin" />}
        {error && <p className="error-text">{error}</p>}
        {list !== null && !ordered.length && (
          <div className="ask-chat-empty">
            <MessageCircleQuestion size={34} />
            <p>{q ? 'No chats match.' : 'No chats yet.'}</p>
            {!q && <p className="hint">Start one with the new-chat button: about this note, its folder or all your notes.</p>}
          </div>
        )}
        {sort !== 'subject' && flat.length > 0 && <div className="ask-browser-flat" role="grid" aria-label="Chats">{flat.map(({ c, subject }) => row(c, subject, true))}</div>}
        {sort === 'subject' &&
          ordered.map(([key, g]) => (
          <section key={key} className="ask-browser-group">
            <div className="menu-label">
              {icon(g.subject)} {g.subject.all ? 'All your notes' : g.subject.title}
              {key === first && <span className="ask-browser-here">this note</span>}
            </div>
            <div className="ask-browser-rows" role="grid" aria-label={`Chats about ${g.subject.all ? 'all your notes' : g.subject.title}`}>
              {g.chats.map((c) => row(c, g.subject, false))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
