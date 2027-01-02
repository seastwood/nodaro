import * as Y from 'yjs'
import { generateNKeysBetween } from 'fractional-indexing'
import {
  buildTree,
  compareByOrder,
  countingOf,
  createFolder,
  createTracker,
  effectiveFolderId,
  fieldsFor,
  folderRules,
  getTrackers,
  listFolders,
  listNotes,
  newId,
  orderedBy,
  readTracker,
  sortNotes,
  trackerDone,
  trackerNotes,
  trackerSets,
  trashFolder,
  updateFolder,
  updateNote,
  setDayNote,
  updateTracker,
  videoOf,
  type NoteData,
  type TreeNode,
  folderArchived,
  foldersInUse,
  noteArchived,
} from '@nodaro/core'
import {
  MAX_PACK_NOTES,
  PACKAGE_FILE,
  PACKAGE_VERSION,
  cleanNote,
  countPack,
  packFileIds,
  packNote,
  readManifest,
  unpackNote,
  withoutOrders,
  type PackCounts,
  type PackFolder,
  type PackManifest,
  type PackNode,
  type PackNote,
  type PackNoteInfo,
  type PackTracker,
} from '@nodaro/core/packages'
import { PackFrom, noteMark } from '@nodaro/core/pack-update'
import { attachmentBlob } from './attachments'
import { metaDb } from './db'
import { openFolder } from './folderFold'
import { attachTo, fillNewNote, placeFor } from './newItem'
import { EXT, safeFileName, zipStored } from './noteBundle'
import { loadNoteDoc } from './templates'
import { sync } from './sync'

/**
 * Packages: a folder as one file, to give to someone else
 * =======================================================
 *
 * The zip has `nodaro-package.json` (what it is, its folders, notes, trackers and files), `notes/<id>.json` for
 * each note and the files in `files/`. What goes in and what's taken out is checked in core's packages.ts: a
 * package may come from anyone. It's made and read on this device, so it works with no server.
 *
 * Importing makes new notes, in a new folder: two imports are two copies, and nothing you have changes. The folder
 * remembers what came from where, so a newer version can be put in it instead (packageUpdate.ts).
 */

export interface PackageOptions {
  title: string
  author: string
  description: string
  /** your ticks, card schedule, quiz results, logged sets and marks in books go along */
  progress: boolean
}

/** The folders and notes a package of this folder has, and how many notes stay out: in a folder with a password. */
export function packageContents(folderId: string): { folders: PackFolder[]; notes: NoteData[]; locked: number } {
  const ws = sync.workspace.doc
  const had = listFolders(ws)
  const rules = folderRules(had)
  // (what's in the archive stays out, unless it's an archived folder you pack)
  const packing = folderArchived(folderId, rules)
  const all = packing ? had.filter((f) => !f.trashedAt) : foldersInUse(had, rules)
  const live = new Set(all.map((f) => f.id))
  const mine = listNotes(ws).filter((n) => !n.trashedAt && !n.template && (packing || !noteArchived(n, rules)))
  const out = { folders: [] as PackFolder[], notes: [] as NoteData[], locked: 0 }
  const walk = (node: TreeNode, parent: string | null) => {
    const f = node.folder
    const notes = mine.filter((n) => effectiveFolderId(n, live) === f.id)
    if (rules.get(f.id)?.lockedBy) out.locked += notes.length
    else {
      const words = countingOf(f)
      out.folders.push({
        id: f.id,
        parent,
        name: f.name,
        ...(f.kind === 'binder' ? { kind: f.kind } : {}),
        ...(f.color ? { color: f.color } : {}),
        ...(f.icon ? { icon: f.icon } : {}),
        // (part of a folder that's read in order: so is the package)
        ...(f.ordered || (!parent && orderedBy(all, f.id)) ? { ordered: true } : {}),
        ...(f.readOnly ? { readOnly: true } : {}),
        ...(words ? { words: words.goal ? { goal: words.goal } : {} } : {}),
        ...(videoOf(f) ? { video: videoOf(f)! } : {}),
        ...(f.fields.some((d) => !d.off) || (!parent && fieldsFor(all, f.id).length) ? { fields: parent ? f.fields.filter((d) => !d.off) : fieldsFor(all, f.id) } : {}),
        ...(f.book?.title || f.book?.author ? { book: { title: f.book.title, author: f.book.author } } : {}),
      })
      // as they're shown: in a folder read in order, as dragged, whatever is pinned
      out.notes.push(...(orderedBy(all, f.id) ? [...notes].sort(compareByOrder) : sortNotes(notes, f.sort, f.sortReverse)))
    }
    for (const c of node.children) walk(c, f.id)
  }
  const find = (nodes: TreeNode[]): TreeNode | null => {
    for (const n of nodes) {
      const at = n.folder.id === folderId ? n : find(n.children)
      if (at) return at
    }
    return null
  }
  const root = find(buildTree(all))
  if (root) walk(root, null)
  return out
}

/** Make a package of a folder. `missing`: notes, pictures and files that couldn't be had on this device now. */
export async function makePackage(folderId: string, opts: PackageOptions, onProgress?: (done: number, total: number) => void): Promise<{ zip: Blob; name: string; notes: number; missing: number }> {
  await sync.workspace.loaded
  const { folders, notes } = packageContents(folderId)
  if (!folders.length) throw new Error('That folder has a password, so it can’t be made into a package.')
  if (!notes.length) throw new Error('There are no notes in this folder to put in a package.')
  if (notes.length > MAX_PACK_NOTES) throw new Error(`A package holds at most ${MAX_PACK_NOTES} notes; this folder has ${notes.length}.`)
  const ws = sync.workspace.doc
  const enc = new TextEncoder()
  const inside = new Set(notes.map((n) => n.id))
  const trackerIds = new Set([...getTrackers(ws).entries()].filter(([, m]) => !m.get('trashedAt')).map(([id]) => id))
  const usedTrackers = new Set<string>()
  const fileNames = new Map<string, string>()
  const out: { name: string; data: Uint8Array }[] = []
  const infos: PackNoteInfo[] = []
  let missing = 0
  let done = 0
  for (const n of notes) {
    const { handle, close } = await loadNoteDoc(n.id)
    try {
      const note = packNote(handle.doc, { progress: opts.progress, notes: inside, trackers: trackerIds })
      // (its text hasn't arrived here)
      if (!note.content.length && (n.title || n.snippet)) missing++
      gather(note, usedTrackers, fileNames)
      const words = countingOf(n)
      infos.push({
        id: n.id,
        folder: n.folderId!,
        title: n.title,
        ...(n.color ? { color: n.color } : {}),
        ...(n.pinned ? { pinned: true } : {}),
        ...(words ? { words: words.goal ? { goal: words.goal } : {} } : {}),
        ...(n.file ? { file: n.file } : {}),
      })
      out.push({ name: `notes/${n.id}.json`, data: enc.encode(JSON.stringify(note)) })
    } finally {
      close()
    }
    onProgress?.(++done, notes.length)
  }
  const db = await metaDb()
  const files: PackManifest['files'] = {}
  for (const [id, called] of fileNames) {
    const blob = await attachmentBlob(id)
    if (!blob) {
      missing++
      continue
    }
    const name = (await db.get('blobs', id))?.name || called
    const path = `files/${id}-${safeFileName(name, 'file')}${/\.[a-z0-9]{1,5}$/i.test(name) ? '' : (EXT[blob.type] ?? '')}`
    files[id] = { path, name, type: blob.type }
    out.push({ name: path, data: new Uint8Array(await blob.arrayBuffer()) })
  }
  const trackers = [...usedTrackers].map((id): PackTracker => {
    const t = readTracker(getTrackers(ws).get(id)!)
    return {
      id,
      name: t.name,
      description: t.description,
      category: t.category,
      fields: t.fields,
      graph: t.graph,
      ...(opts.progress ? { sets: trackerSets(ws, id).map(({ id: _id, ...s }) => s), done: [...trackerDone(ws, id)], notes: Object.fromEntries(trackerNotes(ws, id)) } : {}),
    }
  })
  const title = opts.title.trim() || folders[0].name
  const manifest: PackManifest = { format: 'nodaro-package', version: PACKAGE_VERSION, title, author: opts.author.trim(), description: opts.description.trim(), made: Date.now(), folders, notes: infos, trackers, files }
  const readme = `${title}${manifest.author ? `\nby ${manifest.author}` : ''}\n\n${manifest.description ? `${manifest.description}\n\n` : ''}This is a Nodaro package: notes to import into Nodaro (Import, in any folder's menu). Import the zip as it is.\n`
  return {
    zip: zipStored([{ name: PACKAGE_FILE, data: enc.encode(JSON.stringify(manifest)) }, { name: 'README.txt', data: enc.encode(readme) }, ...out]),
    name: `${safeFileName(title, 'Package')} (Nodaro package).zip`,
    notes: infos.length,
    missing,
  }
}

/** The files and trackers a note to be packed uses. */
function gather(note: PackNote, trackers: Set<string>, files: Map<string, string>) {
  const names = new Map<string, string>()
  const look = (nodes: PackNode[]) => {
    for (const n of nodes) {
      if (!('t' in n)) continue
      if (n.t === 'tracker') trackers.add(String(n.a?.trackerId))
      if (n.a?.attachmentId) names.set(String(n.a.attachmentId), String(n.a.name ?? n.a.alt ?? ''))
      if (n.c) look(n.c)
    }
  }
  look(note.content)
  for (const id of packFileIds(note)) if (!files.has(id)) files.set(id, names.get(id) ?? '')
}

/** A package that was read and checked, ready to import once. */
export interface ReadPackage {
  manifest: PackManifest
  notes: { info: PackNoteInfo; id: string; note: PackNote; theirs: string }[]
  /** a note as it is in the zip, not checked yet */
  raw: (id: string) => Promise<unknown>
  counts: PackCounts
  /** how many notes had a tag that gives your AI instructions: that's switched off */
  hadOrders: number
  /** its files: id in the package → what's in the zip */
  files: Map<string, Blob>
  /** its trackers' ids here */
  trackers: Map<string, string>
}

/** The biggest a note's text and ink may be (JSON). */
const MAX_NOTE = 100 * 1024 * 1024

/** Where a package's list of contents is in a zip ("" at its top, or in the one folder around it all); null: it isn't a package. */
export function packageIn(entries: Map<string, Blob>): string | null {
  for (const p of entries.keys()) {
    if (p === PACKAGE_FILE) return ''
    if (p.endsWith(`/${PACKAGE_FILE}`) && p.split('/').length === 2) return p.slice(0, -PACKAGE_FILE.length)
  }
  return null
}

/** Read and check a whole package, before anything is made of it. Throws when it can't be imported. */
export async function readPackage(entries: Map<string, Blob>): Promise<ReadPackage> {
  const at = packageIn(entries)
  if (at === null) throw new Error('That isn’t a Nodaro package.')
  const list = entries.get(`${at}${PACKAGE_FILE}`)!
  if (list.size > MAX_NOTE) throw new Error('That package’s list of contents is too big to read.')
  const manifest = readManifest(await list.text())
  const ids = new Map(manifest.notes.map((n) => [n.id, newId()]))
  const trackers = new Map(manifest.trackers.map((t) => [t.id, newId()]))
  const notes: ReadPackage['notes'] = []
  let hadOrders = 0
  const raw = async (id: string): Promise<unknown> => JSON.parse(await entries.get(`${at}notes/${id}.json`)!.text())
  for (const info of manifest.notes) {
    const blob = entries.get(`${at}notes/${info.id}.json`)
    if (!blob) throw new Error(`That package is damaged: “${info.title || 'a note'}” is missing from it.`)
    if (blob.size > MAX_NOTE) throw new Error(`“${info.title || 'A note'}” in that package is too big to read.`)
    let read: unknown
    try {
      read = await raw(info.id)
    } catch {
      throw new Error(`That package is damaged: “${info.title || 'a note'}” can’t be read.`)
    }
    const { note, hadOrders: had } = withoutOrders(cleanNote(read, { progress: true, note: (id) => ids.get(id) ?? null, tracker: (id) => trackers.get(id) ?? null, fresh: true, seed: ids.get(info.id)! }))
    if (had) hadOrders++
    notes.push({ info, id: ids.get(info.id)!, note, theirs: markInPackage(read, manifest) })
  }
  const files = new Map<string, Blob>()
  for (const [id, f] of Object.entries(manifest.files)) {
    const blob = entries.get(`${at}${f.path}`)
    if (blob) files.set(id, blob)
  }
  return { manifest, notes, counts: countPack(notes.map((n) => n.note)), hadOrders, files, trackers, raw }
}

/** The mark of a note as the package has it: the same for everyone who imports it, and with or without the author's progress. */
function markInPackage(raw: unknown, m: PackManifest): string {
  const notes = new Set(m.notes.map((n) => n.id))
  const trackers = new Set(m.trackers.map((t) => t.id))
  return noteMark(cleanNote(raw, { progress: false, note: (id) => (notes.has(id) ? id : null), tracker: (id) => (trackers.has(id) ? id : null), fresh: false }))
}

/** A package's folder, made here. */
export function addPackFolder(ws: Y.Doc, f: PackFolder, parentId: string | null): string {
  const id = createFolder(ws, { name: f.name, parentId, kind: f.kind })
  // (its order is the one things were shown in)
  updateFolder(ws, id, {
    // (each of them: one moved elsewhere is still someone else's)
    fromPackage: true,
    ...(f.color ? { color: f.color } : {}),
    ...(f.icon ? { icon: f.icon } : {}),
    ...(f.ordered ? { ordered: true } : {}),
    ...(f.words ? { words: f.words } : {}),
    ...(f.video ? { video: f.video } : {}),
    ...(f.book ? { book: f.book } : {}),
    ...(f.fields ? { fields: f.fields } : {}),
  })
  return id
}

/** A package's tracker, made here under this id. */
export function addPackTracker(ws: Y.Doc, t: PackTracker, as: string) {
  const id = createTracker(ws, { id: as, name: t.name, fields: t.fields, description: t.description, category: t.category })
  updateTracker(ws, id, { graph: t.graph })
  const m = getTrackers(ws).get(id)!
  ws.transact(() => {
    const sets = m.get('sets') as Y.Map<unknown>
    for (const s of t.sets ?? []) sets.set(newId(), s)
    const done = m.get('done') as Y.Map<unknown>
    for (const d of t.done ?? []) done.set(d, Date.now())
    for (const [d, text] of Object.entries(t.notes ?? {})) setDayNote(ws, id, d, text)
  })
}

/** Import a package that was read, into a folder (null: at the top level). Returns its new folder and notes. */
export async function importPackage(pack: ReadPackage, into: string | null): Promise<{ folderId: string; noteIds: string[] }> {
  const place = placeFor(into) // (a locked folder: refused before anything is made)
  await sync.workspace.loaded
  const ws = sync.workspace.doc
  const { manifest } = pack

  // files first, so the notes find their pictures when they appear; only the ones a note uses
  const files = new Map<string, string>()
  for (const { note } of pack.notes)
    for (const id of packFileIds(note)) {
      const blob = pack.files.get(id)
      if (!blob || files.has(id)) continue
      const f = manifest.files[id]
      files.set(id, await attachTo(place, new Blob([blob], { type: f.type || 'application/octet-stream' }), f.name))
    }

  const folders = new Map<string, string>()
  const noteIds: string[] = []
  try {
    for (const f of manifest.folders) folders.set(f.id, addPackFolder(ws, f, f.parent ? folders.get(f.parent)! : into))
    for (const t of manifest.trackers) addPackTracker(ws, t, pack.trackers.get(t.id)!)
    // what came from where, for when there's a newer version
    const from = PackFrom.start(ws, folders.get(manifest.folders[0].id)!, manifest.folders[0].id)
    ws.transact(() => {
      for (const f of manifest.folders) from.set('folders', f.id, { id: folders.get(f.id)!, name: f.name })
      for (const [t, id] of pack.trackers) from.set('trackers', t, id)
      for (const [f, id] of files) from.set('files', f, id)
    })
    const orders = new Map([...folders.keys()].map((f) => [f, generateNKeysBetween(null, null, pack.notes.filter((n) => n.info.folder === f).length)]))
    for (const { info, id, note, theirs } of pack.notes) {
      let mine = ''
      await fillNewNote({ folderId: folders.get(info.folder)!, title: info.title, place, id, file: info.file }, (content) => {
        Y.applyUpdate(content.doc!, unpackNote(note, files))
        mine = noteMark(content.doc!)
      })
      from.set('notes', info.id, { id, theirs, mine })
      noteIds.push(id)
      updateNote(ws, id, {
        order: orders.get(info.folder)!.shift()!,
        ...(info.color ? { color: info.color } : {}),
        ...(info.pinned ? { pinned: true } : {}),
        ...(info.words ? { words: info.words } : {}),
      })
    }
    from.made = manifest.made
    // (last: nothing can be put in a read-only folder)
    for (const f of manifest.folders) if (f.readOnly) updateFolder(ws, folders.get(f.id)!, { readOnly: true })
  } catch (e) {
    // not half a package
    const root = folders.get(manifest.folders[0].id)
    if (root) trashFolder(ws, root)
    throw e
  }
  if (into) openFolder(into)
  return { folderId: folders.get(manifest.folders[0].id)!, noteIds }
}
