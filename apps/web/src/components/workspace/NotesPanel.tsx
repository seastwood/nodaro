import { useEffect, useMemo, useRef, useState } from 'react'
import * as Y from 'yjs'
import { Bot, Brain, BrushCleaning, FileText, ListTodo, Plus, Sparkles } from 'lucide-react'
import { extractTags, updateNote, type FolderData } from '@nodaro/core'
import { useWorkspace, workspaceDoc } from '../../lib/workspace'
import { fillNewNote, placeFor } from '../../lib/newItem'
import { showToast } from '../../lib/toast'
import { skillIdeaBox } from '../../editor/aiSkillIdea'
import { api } from '../../lib/api'
import type { SkillIdea } from '../../lib/skillIdeas'
import { NoteIcon } from '../NoteIcon'
import { aiName, type Project } from '../../lib/workspaceApi'

/**
 * The project's notes beside its code: its memory (what Claude learned), its
 * context notes (#ai-context: what Claude should always know), and the rest.
 * Any of them can be handed to Claude, and a new one made without leaving.
 */

const block = (name: string, text: string, attrs: Record<string, unknown> = {}) => {
  const el = new Y.XmlElement(name)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v as string)
  if (text) el.insert(0, [new Y.XmlText(text)])
  return el
}

async function makeNote(folderId: string | null, title: string, body: string[]): Promise<string> {
  const place = placeFor(folderId)
  const id = await fillNewNote({ folderId, title, place }, (content) => content.insert(0, [block('heading', title, { level: 1 }), ...body.map((t) => block('paragraph', t))]))
  // (an encrypted note's tags are sealed with its other details)
  const tags = place ? [] : extractTags(body.join('\n'))
  if (tags.length) updateNote(workspaceDoc, id, { tags })
  return id
}

const failed = (e: Error) => showToast(e.message)

function inFolder(folders: FolderData[], root: string | null): Set<string | null> {
  const out = new Set<string | null>([root])
  if (!root) return out
  let grew = true
  while (grew) {
    grew = false
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id) && !f.trashedAt) (out.add(f.id), (grew = true))
  }
  return out
}

/** What an AI suggests for “Always true” in the memory note: read it, and add it or not. */
function MemoryIdea({ noteId }: { noteId: string }) {
  const at = useRef<HTMLDivElement>(null)
  const [idea, setIdea] = useState<SkillIdea | null>(null)
  const [done, setDone] = useState(false)
  const doneRef = useRef(false)
  useEffect(() => {
    let gone = false
    const look = () =>
      void api<{ ideas?: SkillIdea[] }>('GET', '/api/skills').then(
        (r) => {
          const found = r.ideas?.find((i) => i.memory && i.replaces?.id === noteId)
          if (gone) return
          // (decided elsewhere: it goes; decided here: what became of it stays)
          if (!found) return setIdea((i) => (doneRef.current ? i : null))
          doneRef.current = false
          setDone(false)
          setIdea((i) => (i?.id === found.id ? i : found))
        },
        () => {},
      )
    look()
    // (an AI in a terminal beside this may be about to suggest one)
    const timer = setInterval(() => document.visibilityState === 'visible' && look(), 20_000)
    return () => ((gone = true), clearInterval(timer))
  }, [noteId])
  const id = idea?.id
  useEffect(() => {
    if (id) at.current?.replaceChildren(skillIdeaBox(id, () => ((doneRef.current = true), setDone(true))))
  }, [id])
  if (!idea) return null
  return (
    <div className="ws-memory-idea">
      {!done && <p>AI suggests what it should always know in this project{idea.why ? `: ${idea.why}` : '.'}</p>}
      <div ref={at} />
    </div>
  )
}

export function NotesPanel({ project, onOpenNote, onSendToAi }: { project: Project; onOpenNote: (id: string) => void; onSendToAi: (text: string) => void }) {
  const ws = useWorkspace()
  const [title, setTitle] = useState('')
  const folder = project.folderId ? ws.folders.find((f) => f.id === project.folderId) : null
  const notes = useMemo(() => {
    const ids = inFolder(ws.folders, project.folderId)
    return ws.notes.filter((n) => !n.trashedAt && !n.template && ids.has(n.folderId ?? null)).sort((a, b) => b.updatedAt - a.updatedAt)
  }, [ws.notes, ws.folders, project.folderId])
  const memory = notes.find((n) => n.id === project.memoryNoteId)
  const context = notes.filter((n) => n.tags.includes('ai-context'))
  const rest = notes.filter((n) => n !== memory && !context.includes(n))
  const where = folder ? `the Nodaro folder “${folder.name}”` : 'Nodaro'

  const ask = (n: { id: string; title: string }) => onSendToAi(`Read the Nodaro note “${n.title || 'Untitled'}” (id: ${n.id}) with read_note, then `)

  const row = (n: (typeof notes)[number], icon: React.ReactNode) => (
    <li key={n.id}>
      <div className="ws-tree-row">
        <button className="ws-tree-name" onClick={() => onOpenNote(n.id)} title={n.title}>
          {icon}
          <span>
            {n.title || 'Untitled'}
            <small> {new Date(n.updatedAt).toLocaleDateString()}</small>
          </span>
        </button>
        <button className="ws-tree-ai" onClick={() => ask(n)} title={`Send to ${aiName(project)}`}>
          <Bot size={13} />
        </button>
      </div>
    </li>
  )

  return (
    <div className="ws-notes">
      <div className="ws-side-head">
        <span className="ws-side-title">
          <FileText size={14} /> {folder?.name ?? 'Notes'}
        </span>
      </div>
      <div className="ws-side-body">
        <div className="ws-quick">
          <button onClick={() => onSendToAi(`Work on the to-dos marked Ready for AI in ${where}: list_tasks, then claim, do and complete each one (ask_user if one needs my decision).\r`)}>
            <ListTodo size={14} /> Work on its Ready for AI to-dos
          </button>
          <button onClick={() => onSendToAi(`Add what we learned and decided in this session to the project's memory note${memory ? ` (id: ${memory.id})` : ''} with append_to_note.\r`)}>
            <Brain size={14} /> Save to memory
          </button>
          {memory && (
            <button
              onClick={() =>
                onSendToAi(
                  `Tidy up the project's memory note (id: ${memory.id}): read it with read_note (images: false; when it says there's more, go on with from), then suggest with suggest_memory what should be under “Always true”: the rules, traps and places any work here needs. Change nothing in the note yourself.\r`,
                )
              }
            >
              <BrushCleaning size={14} /> Tidy up memory
            </button>
          )}
        </div>
        {memory && <MemoryIdea key={memory.id} noteId={memory.id} />}
        <ul className="ws-tree">
          {memory && row(memory, <Brain size={14} />)}
          {context.map((n) => row(n, <Sparkles size={14} />))}
          {!context.length && (
            <li>
              <div className="ws-tree-row">
                <button
                  className="ws-tree-name muted"
                  onClick={() =>
                    void makeNote(project.folderId, `${project.name} – context`, [
                      'What AI should always know about this project: conventions, how to test, where things live, what not to touch.',
                      '#ai-context',
                    ]).then(onOpenNote, failed)
                  }
                >
                  <Plus size={14} /> <span>A context note for AI</span>
                </button>
              </div>
            </li>
          )}
          {rest.map((n) => row(n, <NoteIcon note={n} size={14} />))}
        </ul>
        <form
          className="ws-new-note"
          onSubmit={(e) => {
            e.preventDefault()
            const t = title.trim()
            if (!t) return
            setTitle('')
            void makeNote(project.folderId, t, ['']).then(onOpenNote, (e: Error) => (setTitle(t), failed(e)))
          }}
        >
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New note in this project" />
          <button type="submit" disabled={!title.trim()} aria-label="Make the note">
            <Plus size={14} />
          </button>
        </form>
      </div>
    </div>
  )
}
