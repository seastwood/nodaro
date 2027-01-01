import * as Y from 'yjs'
import { WORKSPACE_DOC, createNote, effectiveFolderId, folderArchived, folderRules, getContent, listFolders, noteDocName, noteReadOnly, type NoteData } from '@nodaro/core'
import { refreshMeta } from './aiTaskWrite'
import { markdownToNodes } from './importNotes'
import { ProjectError } from './projects'
import type { SyncEngine } from './sync'

/** A paragraph of plain text: nothing in it is read as Markdown. */
export const para = (text: string) => {
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(text)])
  return p
}

/**
 * The note in a project's folder that Nodaro files its to-dos in (githubWatch.ts, previewReport.ts): the one used
 * before (`kept`), else one with this title, else a new one that starts with `intro`. Never a locked, archived or encrypted one.
 */
export async function projectNote(sync: SyncEngine, folderId: string | null, o: { title: string; intro: string; kept?: string }): Promise<NoteData> {
  const ws = sync.getDoc(WORKSPACE_DOC)!
  const folders = listFolders(ws).filter((f) => !f.trashedAt)
  const live = new Set(folders.map((f) => f.id))
  if (folderId && !live.has(folderId)) throw new ProjectError(409, 'This project’s notes folder is gone: choose one in Edit project')
  const rules = folderRules(folders)
  if (folderArchived(folderId, rules)) throw new ProjectError(409, 'This project’s notes folder is in the archive: take it out, or choose another in Edit project')
  const usable = (n: NoteData | undefined): n is NoteData => Boolean(n && !n.trashedAt && !n.archivedAt && !n.template && !n.sealedMeta && !noteReadOnly(n, rules).readOnly && (effectiveFolderId(n, live) ?? null) === (folderId ?? null))
  const kept = sync.noteMeta().get(o.kept ?? '')
  const have = usable(kept) ? kept : [...sync.noteMeta().values()].filter((n) => n.title.trim() === o.title && usable(n)).sort((a, b) => a.createdAt - b.createdAt)[0]
  let id = have?.id ?? ''
  if (!id) {
    await sync.change(WORKSPACE_DOC, (d) => void (id = createNote(d, { title: o.title, folderId })))
    await sync.change(noteDocName(id), (doc) => getContent(doc).insert(0, markdownToNodes(`# ${o.title}\n\n${o.intro}`, { attach: () => null, noteFor: () => null })))
    await refreshMeta({ sync }, id, true)
  }
  return sync.noteMeta().get(id)!
}
