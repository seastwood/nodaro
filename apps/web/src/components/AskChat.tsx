import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Book, BookOpen, MessagesSquare, MessageSquare, PencilLine, ChevronLeft, FilePlus2, MessageCircleQuestion, Sparkles, SquarePen, X } from 'lucide-react'
import { useFolderAccess } from '../lib/folderLock'
import { isFinished, redoJob, submitJob, trackJob, useJobs, watchingJob, type Job } from '../lib/jobs'
import { safeLocalGet, safeLocalSet, useStore } from '../lib/store'
import { isSyncConfigured } from '../lib/settings'
import { chatList, markChatSeen } from '../lib/chatList'
import { askChat, browseChats, chatKey, closeAskChat, hideAskChat, notePart, type AskChatTarget, type BookRef } from '../lib/askChat'
import { Popover } from './Popover'
import { useAskHistory, when, type EditChange } from './AskHistory'
import { AskAnswer, Turn, type AskResult } from './AskPanel'
import { ReferencesBar } from './References'
import { ChatModel3d, type ChatModel } from './ChatModel3d'
import { SaveAsNoteDialog } from './SaveAsNoteDialog'
import { useNoteReadOnly } from '../lib/readOnly'
import { api } from '../lib/api'
import { ensureBookText } from '../lib/bookText'
import { asksFor3dModel, chatCommand, FROM_NOTES } from '@nodaro/core'
import { lastMaker } from '../lib/makers'
import type { TurnToSave } from '../lib/askToNote'
import { NewChatMenu } from './ChatBrowser'
import { EditDone } from './AskChatEdit'
import { ChatInput, CopyAnswerButton } from './AskChatInput'

/**
 * The Ask chat ("Ask about this note", "Ask this folder", "Ask your notes").
 *
 * On a big screen it's a panel beside the note (drag its edge to make it wider): it stays on its
 * chat as you go from note to note, so you can read it and write a note at once, and its sources
 * open in the note beside it. On a phone it covers the note; a source opens the note and the chat
 * steps aside ("Back to chat" brings it back). Swiping in from the right edge opens it; swiping
 * right from its left edge closes it. Every chat is kept (on the server): the list of chats shows
 * them all – about all your notes, each folder, each note – to read again or carry on.
 */
export function AskChat({
  target,
  docked,
  current,
  onOpen,
  onShowFolder,
}: {
  target: AskChatTarget
  docked: boolean
  current: { noteId: string; title: string; folderId: string | null } | null
  onOpen: (noteId: string, find?: string) => void
  onShowFolder: (folderId: string) => void
}) {
  const access = useFolderAccess()
  const key = chatKey(target)
  const chatId = useStore(askChat, (s) => s.chat[key] ?? null)
  const setChat = (id: string | null) => askChat.set((s) => ({ chat: { ...s.chat, [key]: id } }))
  const history = useAskHistory(target.all ? {} : target.folderId ? { folderId: target.folderId } : { noteId: target.noteId })
  // on screen: its answers are read
  const unread = useStore(chatList, (s) => (chatId ? (s.list?.find((c) => c.id === chatId)?.unread ?? 0) : 0))
  useEffect(() => {
    if (chatId && unread && document.visibilityState === 'visible') markChatSeen(chatId)
  }, [chatId, unread])
  // what it answers from: your notes, or anything (the AI's own answer: a recipe for the Recipes
  // folder) – kept for each chat window (a note's, a folder's, all notes')
  // – or the book in this note, opened from the reader
  const [chosenMode, setModeState] = useState<Mode>(() => (target.book ? 'book' : (safeLocalGet<Record<string, Mode>>(MODES, {})[key] ?? 'notes')))
  const setMode = (m: Mode) => {
    setModeState(m)
    safeLocalSet(MODES, { ...safeLocalGet<Record<string, Mode>>(MODES, {}), [key]: m })
  }
  // Ask, or Edit: the note changed as asked (only a note's chat, and not a read-only note) – kept for each chat window
  const ro = useNoteReadOnly(target.noteId ?? '')
  const canEdit = Boolean(target.noteId) && !ro.readOnly
  const [editing, setEditingState] = useState<boolean>(() => safeLocalGet<Record<string, boolean>>(EDITS, {})[key] ?? false)
  const setEditing = (v: boolean) => {
    setEditingState(v)
    safeLocalSet(EDITS, { ...safeLocalGet<Record<string, boolean>>(EDITS, {}), [key]: v })
  }
  const edit = canEdit && editing
  // asked from the reader (again): about the book, whatever this chat was set to
  const asked = target.book
  useEffect(() => {
    if (!asked) return
    setModeState('book')
    setEditingState(false)
  }, [asked])
  // the part of the note selected in it: an edit changes just that (unless set aside)
  const part = useStore(notePart, (p) => (p.part && p.part.noteId === target.noteId ? p.part : null))
  const [partOff, setPartOff] = useState<string | null>(null)
  const partKey = part ? `${part.from}-${part.to}-${part.text}` : null
  const selected = edit && part && partOff !== partKey ? part : null
  const jobs = useJobs((s) => s.jobs)
  const conversation = chatId ? history.list?.find((c) => c.id === chatId) : undefined
  const saved = conversation?.turns ?? []
  // questions of this chat not kept yet (being answered, or just answered)
  const live = chatId
    ? jobs
        .filter((j) => isChatJob(j) && !j.replacedBy && (j.id === chatId || j.input.thread === chatId))
        // a question the AI handed to the 3D builder: its model job shows in its place
        .filter((j) => !handedTo(j))
        .filter((j) => !saved.some((t) => t.question === j.input.question && t.at >= j.createdAt))
        .sort((a, b) => a.createdAt - b.createdAt)
        // a stopped question shows as stopped – until it's asked again
        .filter((j, i, all) => j.status !== 'cancelled' || !all.slice(i + 1).some((k) => k.input.question === j.input.question))
    : []
  // chats about this with a question still being answered (a new chat is only kept once answered)
  const ofThis = (j: Job) => {
    const notes = Array.isArray(j.input.notes) ? j.input.notes.map(String) : []
    const folders = Array.isArray(j.input.folders) ? j.input.folders.map(String) : []
    if (target.all) return !notes.length && !folders.length
    return target.folderId ? !notes.length && folders.length === 1 && folders[0] === target.folderId : notes.length === 1 && notes[0] === target.noteId
  }
  // the book it's about: the one asked from, else the one its last question was about
  const lastBook = (live.filter((j) => j.input.mode === 'book').at(-1)?.input.book as BookRef | undefined) ?? [...saved].reverse().find((t) => t.book)?.book
  const book = target.noteId ? (target.book ?? lastBook ?? null) : null
  const mode: Mode = chosenMode === 'book' && !book ? 'notes' : chosenMode
  // a chat that was about the book, opened again: it still is
  const turnedTo = useRef<string | null>(null)
  const lastWasBook = Boolean(saved.at(-1)?.book)
  useEffect(() => {
    if (!chatId || !conversation || turnedTo.current === chatId) return
    turnedTo.current = chatId
    if (lastWasBook) setModeState('book')
  }, [chatId, conversation, lastWasBook])
  const answering = jobs.filter((j) => isChatJob(j) && !isFinished(j) && ofThis(j)).sort((a, b) => b.createdAt - a.createdAt)
  const rootOf = (j: Job) => (typeof j.input.thread === 'string' && j.input.thread ? j.input.thread : j.id)
  // opened with no chat chosen while one is being answered: that one
  const newestBusy = answering[0] ? rootOf(answering[0]) : null
  const loaded = useJobs((s) => s.loaded)
  const decided = useRef(false)
  // a question put in the box from a note ("Ask my notes"): it's for the notes, whatever this chat last answered from
  const draft = useStore(askChat, (s) => s.draft)
  const drafted = useRef(false)
  if (draft) drafted.current = true
  useEffect(() => {
    if (draft) setModeState(askChat.get().target?.book ? 'book' : 'notes')
  }, [draft])
  useEffect(() => {
    if (decided.current || !loaded) return
    decided.current = true
    // (a question put in the box is for a new chat)
    if (!chatId && newestBusy && !drafted.current) setChat(newestBusy)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])
  const empty = !chatId
  const busy = live.some((j) => !isFinished(j))
  const [error, setError] = useState<string | null>(null)
  /** the book's text is being read, before its first question goes */
  const [reading, setReading] = useState(false)

  // a question handed to the 3D builder: that job is followed like one asked for here
  const handed = jobs.map(handedTo).filter((id): id is string => Boolean(id) && !jobs.some((j) => j.id === id)).join(',')
  useEffect(() => {
    if (handed) handed.split(',').forEach(trackJob)
  }, [handed])
  // while they're on screen, no "finished" toast for them
  const liveIds = live.map((j) => j.id).join(',')
  useEffect(() => {
    const ids = liveIds ? liveIds.split(',') : []
    ids.forEach((id) => watchingJob(id, true))
    return () => ids.forEach((id) => watchingJob(id, false))
  }, [liveIds])

  const scope = target.all
    ? { folders: [] as string[], unlocked: access.unlockedIds }
    : target.folderId
    ? { folders: [target.folderId], unlocked: access.unlockedIds }
    : {
        folders: [] as string[],
        notes: [target.noteId!],
        unlocked: access.unlockedIds,
      }
  const send = async (question: string, as: Mode | 'edit' = edit ? 'edit' : mode) => {
    setError(null)
    if (!isSyncConfigured()) return setError('Asking uses the AI agents on your Nodaro server – connect one in Settings.')
    // the chat so far, so a follow-up can say "it" and "that" (a model made in it: what it is, and its script)
    const modelText = (m: ChatModel) => `Made a 3D model: ${m.title}. Its Sculta script:\n${m.script.slice(0, 4000)}`
    const usesOf = (j: Job) => (Array.isArray(j.result?.uses) ? { uses: j.result.uses.map(String) } : {})
    const turns = [
      ...saved.map((t) => ({
        question: t.question,
        answer: t.model ? modelText(t.model) : t.answer,
        sources: t.sources.map((s) => s.noteId),
        // (so the server knows whose text this is, once one of them is encrypted)
        ...(t.uses ? { uses: t.uses } : {}),
      })),
      ...live
        .filter((j) => j.status === 'done' && (typeof j.result?.answer === 'string' || (j.kind === 'model3d' && j.result?.model)))
        .map((j) => {
          if (j.kind === 'model3d') return { question: String(j.input.question ?? j.input.request), answer: modelText(j.result!.model as ChatModel), sources: [] as string[], ...usesOf(j) }
          const r = j.result as unknown as AskResult
          return {
            question: String(j.input.question),
            answer: r.answer,
            sources: r.sources.map((s) => s.noteId),
            ...usesOf(j),
          }
        }),
    ]
    // "make a 3D model of a phone stand": made (Sculta builds what your AI writes) and shown here in the chat,
    // rather than answered – added to a note only if you want it
    // typed commands decide for themselves: "/3d a hook" is made; "/ask …" is answered, whatever it says
    // (the server picks other requests' tools: a 3D model or a to-do, where the AI can call tools)
    const command = chatCommand(question)
    if (as !== 'edit' && command?.command !== 'ask' && ((as !== 'book' && asksFor3dModel(question)) || (command?.command === '3d' && command.rest))) {
      try {
        // the notes it's about: this note, or those the chat's answers came from
        const fromChat = turns.flatMap((t) => t.sources)
        const notes = [...new Set(target.noteId ? [target.noteId] : fromChat.reverse())].slice(0, 8)
        const fromNotes = FROM_NOTES.test(question)
        const about =
          notes.length && (fromNotes || turns.some((t) => t.sources.length))
            ? { notes, unlocked: access.unlockedIds }
            : // "based on the game manual" asked of all notes or a folder: the server finds the notes, as Ask does
              fromNotes
              ? { search: true, folders: scope.folders, unlocked: access.unlockedIds }
              : null
        const r = await api<{ jobId: string }>('POST', '/api/models3d/add', {
          request: command?.command === '3d' ? command.rest : question,
          maker: lastMaker(),
          ...(about ? { about } : {}),
          chat: { ...scope, question, ...(chatId ? { thread: chatId, history: turns } : {}) },
        })
        trackJob(r.jobId)
        if (!chatId) setChat(r.jobId)
      } catch (e) {
        setError((e as Error).message)
        throw e
      }
      return
    }
    const input: Record<string, unknown> = {
      ...scope,
      tzOffset: new Date().getTimezoneOffset(),
      question,
      ...(as === 'general' ? { mode: 'general' } : as === 'edit' ? { mode: 'edit' } : as === 'book' && book ? { mode: 'book', book } : {}),
      ...(as === 'edit' && selected ? { part: { from: selected.from, to: selected.to, text: selected.text } } : {}),
    }
    try {
      // (the first question about a book: its text goes to your server)
      if (as === 'book' && book) {
        setReading(true)
        await ensureBookText(target.noteId!, book).finally(() => setReading(false))
      }
      if (!chatId) {
        // a new chat (asked with no chat open, or from the list of chats): its first question's job names it
        const j = await submitJob({ kind: 'ask', title: question, input })
        setChat(j.id)
      } else {
        await submitJob({
          kind: 'ask',
          title: question,
          input: { ...input, thread: chatId, history: turns },
        })
      }
    } catch (e) {
      setError((e as Error).message)
      throw e
    }
  }
  const retry = (j: Job) =>
    j.kind === 'model3d'
      ? void redoJob(j.id).catch((e) => setError((e as Error).message))
      : void (j.input.mode === 'book' && target.noteId ? ensureBookText(target.noteId, j.input.book as BookRef) : Promise.resolve())
      .then(() => submitJob({ kind: 'ask', title: String(j.input.question), input: j.input }))
      // the chat's first question asked again: the chat is the new one
      .then((n) => j.id === chatId && setChat(n.id))
      .catch((e) => setError((e as Error).message))

  // saving an answer (or the whole chat) as a note
  const [saving, setSaving] = useState<TurnToSave[] | null>(null)
  const doneLive: TurnToSave[] = live
    .filter((j) => j.status === 'done' && j.input.mode !== 'edit' && (typeof j.result?.answer === 'string' || (j.kind === 'model3d' && j.result?.model)))
    .map((j) => {
      if (j.kind === 'model3d') {
        const model = j.result!.model as ChatModel
        return { question: String(j.input.question ?? j.input.request), answer: `Made a 3D model: ${model.title}.`, sources: [], model }
      }
      const r = j.result as unknown as AskResult
      return { question: String(j.input.question), answer: r.answer, sources: r.sources, cites: r.cites }
    })
  /** an answer from the notes that found nothing in them: the same question, answered without them */
  const notFound = (r: { answer: string; sources: unknown[]; general?: boolean }) =>
    !r.general && !r.sources.length && /don['’]t contain|do not contain|doesn['’]t (?:say|mention|contain)|no (?:information|mention)|not (?:mentioned|found|in (?:the|your) notes)/i.test(r.answer)
  const withoutNotes = (q: string, ofBook = false) => (
    <button className="text ask-save" onClick={() => void send(q, 'general').catch(() => {})} disabled={busy}>
      <Sparkles size={14} /> Answer without {ofBook ? 'the book' : 'my notes'}
    </button>
  )
  // asked in Ask what reads like a change to make ("make this a checklist"): one tap does it as an edit
  const asEdit = (q: string) =>
    canEdit && !edit && CHANGE_REQUEST.test(q) ? (
      <button
        className="text ask-save"
        disabled={busy}
        onClick={() => {
          setEditing(true)
          void send(q, 'edit').catch(() => {})
        }}
      >
        <PencilLine size={14} /> Make this change to the note
      </button>
    ) : null
  const allTurns: TurnToSave[] = [...saved.filter((t) => !t.edit).map((t) => ({ question: t.question, answer: t.answer, sources: t.sources, cites: t.cites, ...(t.model ? { model: t.model } : {}) })), ...doneLive]
  const saveButton = (t: TurnToSave) => (
    <>
      <button className="text ask-save" onClick={() => setSaving([t])}>
        <FilePlus2 size={14} /> Save as note
      </button>
      <CopyAnswerButton turn={t} />
    </>
  )

  /** a 3D model made here: to look at, and add to a note if you want it */
  const modelCard = (m: ChatModel) => (
    <ChatModel3d model={m} chatId={chatId!} noteId={canEdit ? target.noteId! : null} folderId={target.folderId ?? (target.noteId ? current?.folderId : null) ?? null} onOpen={(id) => go(id)} />
  )

  /** a source: the note, at the line with the answer – beside the chat, or with the chat stepping aside (phone) */
  const go = (noteId: string, find?: string) => {
    if (!docked) hideAskChat()
    onOpen(noteId, find)
  }

  // the newest message in view
  const scroller = useRef<HTMLDivElement>(null)
  const count = saved.length + live.length
  const writing = live.map((j) => (j.partial as { answer?: string } | undefined)?.answer?.length ?? 0).join(',')
  const nearBottom = useRef(true)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
    nearBottom.current = true
  }, [count, chatId, Boolean(conversation)])
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight
  }, [writing, liveIds.length, live.map((j) => j.status).join(',')])

  // Escape closes it – beside the note, only from inside the chat (Escape in the note is the note's)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || newMenuRef.current || (docked && !root.current?.contains(document.activeElement))) return
      closeAskChat()
    }
    // (before the menu's own Escape handler has closed it)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [docked])
  const newBtn = useRef<HTMLButtonElement>(null)
  const [newMenu, setNewMenu] = useState(false)
  // (Escape with the menu open closes the menu, not the chat)
  const newMenuRef = useRef(false)
  newMenuRef.current = newMenu

  // brought in by a finger (it places it) – or with a button: it slides in by itself
  const startX = useStore(askChat, (s) => s.dragX)
  const [slidIn] = useState(() => askChat.get().dragX !== null)
  const about = target.all ? 'Ask your notes' : target.folderId ? 'Ask this folder' : mode === 'book' ? 'Ask about this book' : 'Ask about this note'
  const openSubject = () => (target.noteId ? go(target.noteId) : target.folderId ? onShowFolder(target.folderId) : undefined)
  return (
    <div
      ref={root}
      className={`ask-chat${docked ? ' docked' : slidIn ? '' : ' slides-in'}`}
      style={!docked && startX !== null ? { transform: `translateX(${startX}px)`, transition: 'none' } : undefined}
      role={docked ? 'complementary' : 'dialog'}
      aria-label={`${about}: ${target.title || 'this note'}`}
    >
      <header className="ask-chat-head">
        {docked ? (
          <button className="icon" onClick={closeAskChat} aria-label="Close the chat" title="Close the chat">
            <X size={19} />
          </button>
        ) : (
          <button className="icon" onClick={closeAskChat} aria-label={target.noteId ? 'Back to the note' : 'Back'} title="Back">
            <ChevronLeft size={22} />
          </button>
        )}
        <button className="icon" aria-label="All chats" title="All chats" onClick={browseChats}>
          <MessagesSquare size={19} />
        </button>
        <button className="ask-chat-title" onClick={openSubject} disabled={target.all} title={target.noteId ? 'Open the note' : target.folderId ? 'Show the folder' : undefined}>
          <span className="ask-chat-kicker">
            <MessageCircleQuestion size={13} /> {about}
          </span>
          <span className="ask-chat-name">{target.title || 'Untitled'}</span>
        </button>
        <button className="icon" aria-label="Save the chat as a note" title="Save the chat as a note" onClick={() => setSaving(allTurns)} disabled={!allTurns.length}>
          <FilePlus2 size={19} />
        </button>
        <button ref={newBtn} className="icon" aria-label="New chat" title="New chat" onClick={() => setNewMenu((v) => !v)}>
          <SquarePen size={19} />
        </button>
        {newMenu && (
          <Popover anchorRef={newBtn} align="right" onClose={() => setNewMenu(false)}>
            <NewChatMenu target={target} current={current} onDone={() => setNewMenu(false)} onSame={() => setChat(null)} />
          </Popover>
        )}
      </header>
      {target.noteId && <ReferencesBar noteId={target.noteId} onOpen={go} />}

      <div
        className="ask-chat-body"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
        }}
      >
        {empty ? (
          <div className="ask-chat-empty">
            {mode === 'book' ? (
              <>
                <Book size={34} />
                <p>
                  Ask about “{book!.title}”. Your AI reads the passages that fit your question, and each source opens the book at its place.
                </p>
                <p className="hint">The first question sends the book’s text to your own server. A long book isn’t read whole for each question: ask about one chapter for a fuller summary.</p>
              </>
            ) : mode === 'general' ? (
              <>
                <Sparkles size={34} />
                <p>Ask your AI anything – a recipe, an email, an idea. It answers from what it knows, not from your notes.</p>
                <p className="hint">Like an answer? Save it as a note{target.folderId ? ' – it’s suggested for this folder' : ''}.</p>
              </>
            ) : (
              <>
                <MessageCircleQuestion size={34} />
                <p>
              Ask anything about {target.all ? 'your notes' : target.folderId ? 'the notes in this folder' : 'this note'}. The answer comes only from{' '}
              {target.all ? 'them' : target.folderId ? 'them' : 'it (and the notes it also reads)'}, and
              each source takes you to the spot it came from.
            </p>
            <p className="hint">Your chats are kept here – come back to them any time.</p>
            <p className="hint">
              It can act on what you ask, too: <code>/3d</code> a phone stand makes a 3D model{target.noteId ? <>, <code>/todo</code> order bearings adds a to-do here</> : null}, and <code>/ask</code> just answers.
            </p>
                        </>
            )}
          </div>
        ) : (
          <div className="ask-chat-messages">
            {saved.map((t, i) => (
              <div key={`${i}-${t.at}`} className="ask-chat-turn">
                <div className="ask-chat-q">
                  {t.question}
                  <span className="ask-chat-time">{when(t.at)}</span>
                </div>
                <div className="ask-chat-a ask-panel">
                  {t.model ? (
                    modelCard(t.model)
                  ) : t.edit ? (
                    <EditDone answer={t.answer} job={t.edit.job} changed={t.edit.changed} reverted={Boolean(t.edit.reverted)} changes={t.edit.changes} />
                  ) : (
                    <>
                      <AskAnswer result={{ answer: t.answer, sources: t.sources, cites: t.cites, read: t.read, general: t.general }} onOpen={go} />
                      {saveButton({ question: t.question, answer: t.answer, sources: t.sources, cites: t.cites })}
                      {notFound(t) && i === saved.length - 1 && !live.length && withoutNotes(t.question, Boolean(t.book))}
                      {!t.book && i === saved.length - 1 && !live.length && asEdit(t.question)}
                    </>
                  )}
                </div>
              </div>
            ))}
            {live.map((j) => (
              <div key={j.id} className="ask-chat-turn">
                <div className="ask-chat-q">{String(j.input.question)}</div>
                <div className="ask-chat-a ask-panel">
                  {j.kind === 'model3d' && j.status === 'done' && j.result?.model ? (
                    modelCard(j.result.model as ChatModel)
                  ) : j.input.mode === 'edit' && j.status === 'done' ? (
                    <EditDone
                      answer={String(j.result?.answer ?? '')}
                      job={j.id}
                      changed={Number((j.result?.edit as { changed?: number } | undefined)?.changed ?? 0)}
                      reverted={Boolean(j.result?.reverted)}
                      changes={(j.result?.edit as { changes?: EditChange[] } | undefined)?.changes}
                    />
                  ) : (
                    <Turn job={j} onRetry={() => retry(j)} onOpen={go} />
                  )}
                  {j.status === 'done' && typeof j.result?.answer === 'string' && saveButton(doneLive.find((t) => t.question === String(j.input.question))!)}
                  {j.kind === 'ask' && j.status === 'done' && j === live[live.length - 1] && notFound(j.result as unknown as AskResult) && withoutNotes(String(j.input.question), j.input.mode === 'book')}
                  {j.kind === 'ask' && j.input.mode !== 'edit' && j.input.mode !== 'book' && j.status === 'done' && j === live[live.length - 1] && asEdit(String(j.input.question))}
                </div>
              </div>
            ))}
            {chatId && !conversation && !live.length && <p className="hint">This chat is no longer kept.</p>}
          </div>
        )}
      </div>

      <div className="ask-modes">
        <div className={`ask-mode${edit ? ' off' : ''}`} role="radiogroup" aria-label="Answer from" aria-disabled={edit}>
          {book && (
            <button role="radio" disabled={edit} aria-checked={mode === 'book'} className={mode === 'book' ? 'on' : ''} onClick={() => setMode('book')} title={`Answers come only from “${book.title}”`}>
              <Book size={14} /> This book
            </button>
          )}
          <button role="radio" disabled={edit} aria-checked={mode === 'notes'} className={mode === 'notes' ? 'on' : ''} onClick={() => setMode('notes')} title="Answers come only from your notes, with their sources">
            <BookOpen size={14} /> {target.all ? 'Your notes' : target.folderId ? 'This folder' : 'This note'}
          </button>
          <button role="radio" disabled={edit} aria-checked={mode === 'general'} className={mode === 'general' ? 'on' : ''} onClick={() => setMode('general')} title="Your AI answers from what it knows – a recipe, an email, an idea – not from your notes">
            <Sparkles size={14} /> Anything
          </button>
        </div>
        {canEdit && (
          <div className="ask-mode" role="radiogroup" aria-label="Ask or edit">
            <button role="radio" aria-checked={!edit} className={!edit ? 'on' : ''} onClick={() => setEditing(false)} title="Ask about the note – it isn't changed">
              <MessageSquare size={14} /> Ask
            </button>
            <button role="radio" aria-checked={edit} className={edit ? 'on' : ''} onClick={() => setEditing(true)} title="Tell your AI how to change this note – you can revert any change">
              <PencilLine size={14} /> Edit
            </button>
          </div>
        )}
      </div>
      {!edit && mode === 'book' && book?.chapter && (
        <div className="ask-edit-tools">
          <span className="ask-edit-part" title={book.chapter.label}>
            <span>
              Only the chapter <q>{book.chapter.label}</q>
            </span>
            <button className="icon" onClick={() => askChat.set({ target: { ...target, book: { ...book, chapter: undefined } } })} aria-label="Ask about the whole book instead" title="Ask about the whole book instead">
              <X size={13} />
            </button>
          </span>
        </div>
      )}
      {edit && (
        <div className="ask-edit-tools">
          {selected && (
            <span className="ask-edit-part" title={selected.text}>
              <span>
                Just the selected part: <q>{selected.text.replace(/\s+/g, ' ').slice(0, 60)}</q>
              </span>
              <button className="icon" onClick={() => setPartOff(partKey)} aria-label="Change the whole note instead" title="Change the whole note instead">
                <X size={13} />
              </button>
            </span>
          )}
          <div className="ask-quick" role="group" aria-label="Quick changes">
            {QUICK_EDITS.map((q) => (
              <button key={q.label} disabled={busy} onClick={() => void send(q.ask, 'edit').catch(() => {})} title={q.ask}>
                {q.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <ChatInput
        placeholder={
          edit
            ? selected
              ? 'What to change in the selected part…'
              : 'Tell your AI what to change – “make the list a checklist”…'
            : mode === 'book'
            ? chatId
              ? 'Ask a follow-up…'
              : 'What happens in…? Who is…?'
            : mode === 'general'
            ? chatId
              ? 'Ask a follow-up…'
              : 'Ask your AI anything – a recipe, an email, an idea…'
            : chatId
              ? 'Ask a follow-up…'
              : target.all
                ? 'What do your notes say about…?'
                : target.folderId
                  ? 'Ask about this folder’s notes…'
                  : 'What does it say about…?'
        }
        disabled={busy || reading}
        busyText={reading ? 'Reading the book…' : undefined}
        // (a touch screen: no keyboard until the box is tapped)
        autoFocus={empty && !window.matchMedia?.('(pointer: coarse)').matches}
        error={error}
        onSend={send}
      />
      {saving && (
        <SaveAsNoteDialog
          turns={saving}
          about={target.all ? {} : target.folderId ? { folderId: target.folderId } : { noteId: target.noteId }}
          onClose={() => setSaving(null)}
          onOpen={(id) => go(id)}
        />
      )}
    </div>
  )
}

/** a job that is a turn of a chat: a question, or a 3D model made in it */
/** the job a chat question was handed to (the AI chose to make a 3D model of it) */
const handedTo = (j: Job) => (j.status === 'done' && typeof j.result?.handedTo === 'string' ? j.result.handedTo : null)
const isChatJob = (j: Job) => j.kind === 'ask' || (j.kind === 'model3d' && j.input.chat === true)

type Mode = 'notes' | 'general' | 'book'
/** what each chat window answers from (by its key) */
const MODES = 'nodaro.askMode'
/** a request to change the note, not a question about it ("turn this into a checklist", "sort the list") */
const CHANGE_REQUEST =
  /^\s*(?:please\s+|can you\s+|could you\s+|would you\s+)*(?:make|turn|convert|change|format|reformat|rewrite|reword|organi[sz]e|reorgani[sz]e|sort|alphabeti[sz]e|put|move|add|insert|remove|delete|fix|correct|clean up|tidy|split|merge|combine|group|number|bullet|bold|highlight|rename|replace|translate|shorten|expand)\b/i

/** one tap changes in Edit (the selected part, or the whole note) */
const QUICK_EDITS = [
  { label: 'Fix spelling', ask: 'Fix the spelling, grammar and punctuation. Change nothing else.' },
  { label: 'Tidy formatting', ask: 'Tidy up the formatting: clear headings, lists where things are listed, and consistent spacing. Keep every word.' },
  { label: 'Checklist', ask: 'Make this a checklist (round checks) – each line an item.' },
  { label: 'To-do list', ask: 'Make this a to-do list – each line a to-do.' },
  { label: 'Bullet points', ask: 'Make this bullet points – each line or point a bullet.' },
  { label: 'Shorter', ask: 'Make this shorter and clearer, keeping every fact, name, number and date.' },
  { label: 'Sort A–Z', ask: 'Sort the list items alphabetically.' },
  { label: 'Add headings', ask: 'Add short headings that break this into sections. Keep every word.' },
]

/** the chat windows set to Edit (by key) */
const EDITS = 'nodaro.askEdit'

