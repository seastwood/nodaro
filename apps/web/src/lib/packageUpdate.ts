import * as Y from 'yjs'
import { generateKeyBetween } from 'fractional-indexing'
import { compareByOrder, getTrackers, listFolders, listNotes, newId, noteFileIds, readTracker, updateFolder, updateNote, updateTracker, type NoteData } from '@nodaro/core'
import { cleanNote, packFileIds, unpackNote, withoutOrders, type PackNote, type PackNoteInfo } from '@nodaro/core/packages'
import { PackFrom, noteMark, titled, withProgress, writeOver } from '@nodaro/core/pack-update'
import { attachTo, fillNewNote, placeFor, type SealedPlace } from './newItem'
import { addPackFolder, addPackTracker, type ReadPackage } from './packages'
import { loadNoteDoc } from './templates'
import { sync } from './sync'

/**
 * A newer version of a package, put in the folder made from an older one
 * =====================================================================
 *
 * Note by note (core's packUpdate.ts says how a change is seen):
 *
 * - the author didn't change it: nothing happens, whatever you did with it
 * - only the author changed it: it gets the new text, with your ticks, card schedules and quiz results
 * - you both did: yours stays as it is, and the author's goes beside it ("… (new version)"). A later update
 *   goes on in that one, as long as you leave its text alone
 * - new in the package: it's added, after the note it follows there
 * - you deleted it: it stays deleted. The author took it out: yours stays
 *
 * Each note is remembered as it's done, so an update that was cut short can be done again.
 */

export interface UpdateResult {
  folderId: string
  folder: string
  /** notes with the new text, new ones, and ones put beside yours */
  changed: number
  added: number
  beside: number
  /** folders and trackers that are new, called something else or have new fields */
  places: number
  /** you deleted these, and the author changed them */
  deleted: number
  /** not in the package any more; still here */
  left: number
  /** their text isn't on this device, or they're in a locked folder: not updated now */
  waiting: number
  /** new notes, and the ones beside yours */
  noteIds: string[]
}

/** The folders here made from this package, the last made first. */
export function madeFrom(pack: ReadPackage): { id: string; name: string; made: number }[] {
  const ws = sync.workspace.doc
  return listFolders(ws)
    .filter((f) => !f.trashedAt && f.fromPackage)
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((f) => {
      const from = PackFrom.of(ws, f.id)
      return from?.id === pack.manifest.folders[0].id ? [{ id: f.id, name: f.name, made: from.made }] : []
    })
}

/** Update a folder with a newer version of its package. `dry`: only count what it would do. */
export async function updateFromPackage(pack: ReadPackage, folderId: string, dry = false): Promise<UpdateResult> {
  await sync.workspace.loaded
  // (what you did on another device has to be here first: writing over an old copy would lose it)
  if (!(await sync.upToDate(sync.workspace))) throw new Error('This device isn’t in step with your server now. Connect to it, then try again.')
  const ws = sync.workspace.doc
  const { manifest } = pack
  const from = PackFrom.of(ws, folderId)
  if (!from || from.id !== manifest.folders[0].id) throw new Error('That folder wasn’t made from this package.')
  if (manifest.made < from.made) throw new Error('This is an older version of the package than the one you have.')
  const out: UpdateResult = { folderId, folder: listFolders(ws).find((f) => f.id === folderId)?.name ?? '', changed: 0, added: 0, beside: 0, places: 0, deleted: 0, left: 0, waiting: 0, noteIds: [] }
  const live = () => new Set(listFolders(ws).filter((f) => !f.trashedAt).map((f) => f.id))
  const here = (id: string | undefined): NoteData | null => {
    const n = id ? listed.get(id) : undefined
    return n && !n.trashedAt && (!n.folderId || folders.has(n.folderId)) ? n : null
  }
  const listed = new Map(listNotes(ws).map((n) => [n.id, n]))
  const folders = live()
  const inPack = new Set(manifest.notes.map((n) => n.id))
  out.left = from.all('notes').filter(([id, f]) => !inPack.has(id) && here(f.id)).length

  // where each note of the package is here, for the links between them
  const ids = new Map<string, string>()
  const todo = pack.notes.filter(({ info, id, theirs }) => {
    const was = from.get('notes', info.id)
    ids.set(info.id, was ? was.id : id)
    return !was || was.theirs !== theirs
  })

  const trackers = new Map<string, string>()
  for (const t of manifest.trackers) {
    const was = from.get('trackers', t.id)
    // (a tracker you deleted for good stays gone: its name is left in the text)
    if (!was) trackers.set(t.id, pack.trackers.get(t.id)!)
    else if (getTrackers(ws).has(was)) trackers.set(t.id, was)
  }
  const newIn = (theirs: { id: string }[] | undefined, mine: { id: string }[]) => (theirs ?? []).some((d) => !mine.some((x) => x.id === d.id))
  out.places =
    manifest.folders.filter((f) => {
      const was = from.get('folders', f.id)
      const mine = was && listFolders(ws).find((x) => x.id === was.id && !x.trashedAt)
      return !was || (mine && ((was.name !== f.name && mine.name === was.name) || newIn(f.fields, mine.fields)))
    }).length +
    manifest.trackers.filter((t) => {
      const was = from.get('trackers', t.id)
      const mine = was && getTrackers(ws).get(was)
      return !was || (mine && newIn(t.fields, readTracker(mine).fields))
    }).length
  const at = new Map<string, string>()
  const readOnly: string[] = []
  if (!dry) makePlaces()

  /** Folders and trackers: new ones are made, and a folder you didn't rename gets its new name. */
  function makePlaces() {
    ws.transact(() => {
      for (const f of manifest.folders) {
        const was = from!.get('folders', f.id)
        const mine = was && folders.has(was.id) ? listFolders(ws).find((x) => x.id === was.id)! : null
        if (!was) {
          const id = addPackFolder(ws, f, at.get(f.parent ?? '') ?? folderId)
          from!.set('folders', f.id, { id, name: f.name })
          at.set(f.id, id)
          if (f.readOnly) readOnly.push(id)
        } else if (mine) {
          at.set(f.id, mine.id)
          if (f.name !== was.name) {
            if (mine.name === was.name) updateFolder(ws, mine.id, { name: f.name })
            from!.set('folders', f.id, { ...was, name: f.name })
          }
          const more = (f.fields ?? []).filter((d) => !mine.fields.some((x) => x.id === d.id))
          if (more.length) updateFolder(ws, mine.id, { fields: [...mine.fields, ...more] })
        }
      }
      for (const t of manifest.trackers) {
        const was = from!.get('trackers', t.id)
        if (!was) {
          addPackTracker(ws, t, trackers.get(t.id)!)
          from!.set('trackers', t.id, trackers.get(t.id)!)
        } else if (getTrackers(ws).has(was)) {
          const mine = readTracker(getTrackers(ws).get(was)!)
          const more = t.fields.filter((d) => !mine.fields.some((x) => x.id === d.id))
          if (more.length) updateTracker(ws, was, { fields: [...mine.fields, ...more] })
        }
      }
    })
    for (const f of listFolders(ws)) if (!f.trashedAt) folders.add(f.id)
  }

  /** The package's note, checked, its links and decks as they are in the note `as`. */
  const noteFor = async (info: PackNoteInfo, as: string): Promise<PackNote> =>
    withoutOrders(cleanNote(await pack.raw(info.id), { progress: true, note: (n) => ids.get(n) ?? null, tracker: (t) => trackers.get(t) ?? null, fresh: true, seed: as })).note

  /** The note's files, kept here: ones `doc` has already stay the same. */
  const kept = new Map<string, string>()
  const filesFor = async (note: PackNote, place: SealedPlace, doc?: Y.Doc) => {
    const mine = new Set(doc ? noteFileIds(doc) : [])
    const files = new Map<string, string>()
    for (const id of packFileIds(note)) {
      const was = from.get('files', id)
      if (was && mine.has(was)) {
        files.set(id, was)
        continue
      }
      const blob = pack.files.get(id)
      if (!blob) continue
      const key = `${place?.folder ?? ''}/${id}`
      const f = manifest.files[id]
      if (!kept.has(key)) kept.set(key, await attachTo(place, new Blob([blob], { type: f.type || 'application/octet-stream' }), f.name))
      files.set(id, kept.get(key)!)
    }
    for (const [id, to] of files) if (!from.get('files', id)) from.set('files', id, to)
    return files
  }

  /** A new note for one in the package, after `after` in its folder. Returns its mark. */
  const add = async (info: PackNoteInfo, note: PackNote, id: string, folder: string, after: string | null, doc?: Y.Doc) => {
    const place = placeFor(folder)
    const files = await filesFor(note, place, doc)
    let mine = ''
    await fillNewNote({ folderId: folder, title: info.title, place, id, file: info.file }, (content) => {
      Y.applyUpdate(content.doc!, unpackNote(note, files))
      mine = noteMark(content.doc!)
    })
    updateNote(ws, id, {
      order: orderAfter(id, folder, after),
      ...(info.color ? { color: info.color } : {}),
      ...(info.pinned ? { pinned: true } : {}),
      ...(info.words ? { words: info.words } : {}),
    })
    out.noteIds.push(id)
    return mine
  }

  /** The note before it in the package that's in the same folder here. */
  const before = (info: PackNoteInfo, folder: string): string | null => {
    const there = new Set(listNotesIn(folder).map((n) => n.id))
    let last: string | null = null
    for (const n of manifest.notes) {
      if (n.id === info.id) break
      const id = ids.get(n.id)!
      if (there.has(id)) last = id
    }
    return last
  }

  for (const { info, theirs } of todo) {
    const was = from.get('notes', info.id)
    if (!was) {
      out.added++
      if (dry) continue
      const folder = at.get(info.folder) ?? folderId
      const id = ids.get(info.id)!
      const mine = await add(info, await noteFor(info, id), id, folder, before(info, folder))
      from.set('notes', info.id, { id, theirs, mine })
      continue
    }
    // you deleted yours and kept the one beside it: that's the one now
    const main = here(was.id) ? { id: was.id, mine: was.mine } : here(was.beside?.id) ? was.beside! : null
    if (!main) {
      // (not marked as up to date: put back from Recently Deleted, the same package updates it)
      out.deleted++
      continue
    }
    const r = await bring(main)
    if (r === 'waiting') out.waiting++
    else if (r !== 'yours') {
      out.changed++
      if (!dry) from.set('notes', info.id, { theirs, ...main, mine: r, ...(main.id === was.id && was.beside ? { beside: was.beside } : {}) })
    } else {
      out.beside++
      const old = main.id === was.id && here(was.beside?.id) ? was.beside! : null
      const again = old ? await bring(old, ' (new version)') : 'yours'
      if (again === 'waiting') {
        out.beside--
        out.waiting++
      } else if (!dry) {
        let beside = old && again !== 'yours' ? { id: old.id, mine: again } : null
        if (!beside) {
          const id = newId()
          const { handle, close } = await loadNoteDoc(main.id)
          try {
            const note = titled(withProgress(await noteFor(info, id), handle.doc), ' (new version)')
            const folder = here(main.id)!.folderId
            beside = { id, mine: await add(info, note, id, folder ?? folderId, main.id, folder ? handle.doc : undefined) }
          } finally {
            close()
          }
        }
        from.set('notes', info.id, { theirs, ...main, beside })
      }
    }

    /** Write the new text in this note, unless you changed it. Returns its new mark. */
    async function bring(to: { id: string; mine: string }, title = ''): Promise<string> {
      const n = here(to.id)!
      let place: SealedPlace
      try {
        place = placeFor(n.folderId)
      } catch {
        return 'waiting'
      }
      const { handle, close } = await loadNoteDoc(to.id)
      try {
        const { doc } = handle
        if (!(await sync.upToDate(handle))) return 'waiting'
        if (!doc.getXmlFragment('content').length && (n.title || n.snippet || n.sealedMeta)) return 'waiting'
        if (noteMark(doc) !== to.mine) return 'yours'
        if (dry) return to.mine
        const fresh = await noteFor(info, to.id)
        const files = await filesFor(fresh, place, doc)
        // (you wrote in it meanwhile, here or on another device)
        if (!(await sync.upToDate(handle))) return 'waiting'
        if (noteMark(doc) !== to.mine) return 'yours'
        const note = withProgress(fresh, doc)
        writeOver(doc, title ? titled(note, title) : note, files)
        if (!place && info.file && n.file) updateNote(ws, to.id, { file: info.file })
        return noteMark(doc)
      } finally {
        close()
      }
    }
  }
  for (const id of readOnly) updateFolder(ws, id, { readOnly: true })
  if (!dry && !out.waiting) from.made = manifest.made
  return out

  function listNotesIn(folder: string): NoteData[] {
    return listNotes(ws).filter((n) => n.folderId === folder && !n.trashedAt).sort(compareByOrder)
  }
  function orderAfter(id: string, folder: string, after: string | null): string {
    const others = listNotesIn(folder).filter((n) => n.id !== id)
    const i = after ? others.findIndex((n) => n.id === after) : -1
    try {
      return generateKeyBetween(others[i]?.order ?? null, others[i + 1]?.order ?? null)
    } catch {
      // (two with the same place)
      return generateKeyBetween(others.at(-1)?.order ?? null, null)
    }
  }
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/** What an update does ('plan') or did ('done'), in words. */
export function updateSummary(r: UpdateResult, when: 'plan' | 'done'): string {
  const plan = when === 'plan'
  const parts = [
    r.changed ? `${many(r.changed, 'note')} ${plan ? (r.changed === 1 ? 'gets' : 'get') : 'got'} the new text, with your ticks, card schedules and quiz results kept` : '',
    r.added ? `${many(r.added, 'new note')}` : '',
    r.beside ? `${many(r.beside, 'note')} you changed ${r.beside === 1 ? 'stays' : 'stay'} as ${r.beside === 1 ? 'it is' : 'they are'}, with the new version beside ${r.beside === 1 ? 'it' : 'them'}` : '',
    r.places ? `${many(r.places, 'folder or tracker', 'folders or trackers')} new, renamed or with new fields` : '',
  ].filter(Boolean)
  const more = [
    r.deleted ? `${many(r.deleted, 'note')} you deleted ${r.deleted === 1 ? 'stays' : 'stay'} deleted.` : '',
    r.left ? `${many(r.left, 'note')} ${r.left === 1 ? 'isn’t' : 'aren’t'} in the package any more; you keep ${r.left === 1 ? 'it' : 'them'}.` : '',
    r.waiting ? `⚠ ${many(r.waiting, 'note')} can’t be updated now: locked, or not on this device yet. Unlock or connect, then import the package again.` : '',
  ].filter(Boolean)
  if (!parts.length) return [plan ? 'There’s nothing new in it for you.' : `“${r.folder}” is up to date.`, ...more].join(' ')
  return [`${plan ? '' : `✅ “${r.folder}” is updated: `}${parts.join('; ')}.`, ...more].join(' ')
}
