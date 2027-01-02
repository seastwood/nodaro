import * as Y from 'yjs'
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer' // (jsdom's can't be read back)
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_ATTRS, SEALED_FILE_MIME, createFolder, createNote, dailyTitle, openMeta, getContent, getNotes, getSealed, listFolders, listNotes, newFolderKey, noteDocName, noteFileIds, sealMeta, updateFolder, updateNote } from '@nodaro/core'
globalThis.Blob = NodeBlob as unknown as typeof Blob
globalThis.File = NodeFile as unknown as typeof File

/** The note documents by name, and the files kept, as the app would send them to the server. */
const fake = vi.hoisted(() => ({
  ws: null as unknown as Y.Doc,
  docs: new Map<string, Y.Doc>(),
  blobs: new Map<string, { id: string; blob: Blob; name: string }>(),
  stored: null as unknown as Y.Doc,
  mode: null as null | (() => { kind: string; folder?: string; unlocked?: boolean }),
  server: false,
  state: 'offline',
  inStep: true,
  provider: null as null | { isSynced: boolean },
  /** encrypted notes' details, as opened while unlocked */
  opened: new Map<string, object>(),
}))
vi.mock('./sync', async () => {
  const Y = await import('yjs')
  return {
    syncStatus: { get: () => ({ state: fake.state }) },
    sync: {
      get workspace() {
        return { doc: fake.ws, loaded: Promise.resolve(), provider: fake.provider }
      },
      open(name: string) {
        if (!fake.docs.has(name)) fake.docs.set(name, new Y.Doc())
        return { handle: { doc: fake.docs.get(name)!, loaded: Promise.resolve(), synced: true, mode: fake.mode?.() ?? { kind: 'plain' }, sealed: null }, close: () => {} }
      },
      upToDate: async () => fake.inStep,
      modeFor: () => fake.mode?.() ?? { kind: 'plain' },
    },
  }
})
vi.mock('./workspace', async () => {
  fake.ws ??= new (await import('yjs')).Doc()
  const quiet = { subscribe: () => () => {}, get: () => ({ ids: new Set() }), set: () => {} }
  return {
    get workspaceDoc() {
      return fake.ws
    },
    useWorkspace: () => ({}),
    noteDetails: (id: string) => listNotes(fake.ws).map((n) => ({ ...n, ...fake.opened.get(id) })).find((n) => n.id === id) ?? null,
    onWorkspaceChange: () => () => {},
    unlockedFolders: quiet,
  }
})
vi.mock('./db', () => ({
  metaDb: async () => ({
    get: async (_s: string, id: string) => fake.blobs.get(id),
    getAll: async () => [...fake.blobs.values()],
    put: async (_s: string, v: { id: string; blob: Blob; name: string }) => void fake.blobs.set(v.id, v),
    delete: async (_s: string, id: string) => void fake.blobs.delete(id),
  }),
}))
vi.mock('./settings', async (orig) => ({ ...(await orig<object>()), isSyncConfigured: () => fake.server, apiUrl: (p: string) => p, authHeaders: () => ({}) }))

const { copyPiece, duplicateNote, newNoteFromTemplate, saveAsTemplate } = await import('./templates')
const { addAttachment, addSealedAttachment, attachmentBlob } = await import('./attachments')
const { fillIfLeftEmpty, openDay } = await import('./daily')
const { FileSealer } = await import('./sealFiles')
const { moveToNote } = await import('./moveToNote')
const { startMeeting } = await import('./meeting')
const { addFilesToFolder } = await import('./files')
const { importFiles } = await import('./importFiles')
const { noteFromMarkdown } = await import('./markdownNotes')
const { makePackage } = await import('./packages')
const { packageAsk } = await import('./packageAsk')
const { tabType } = await import('./files')
const { setFolderKey, clearFolderKeys, folderKey } = await import('./folderKeys')
const { makeZip: zipOf } = await import('./zip')
const makeZip = (files: Record<string, string>) => zipOf(Object.entries(files).map(([name, data]) => ({ name, data }))) as Uint8Array<ArrayBuffer>

const LOCK = { salt: '00', hash: '00', iter: 1, seal: { salt: '00', iter: 1, iv: '00', key: '00' } }
const file = (name: string, text: string, type = '') => new File([text], name, { type })
const contentOf = (id: string) => getContent(fake.docs.get(noteDocName(id))!).toString()
/** the note list as it's synced, and the files as they're uploaded: names and contents */
const readable = async () =>
  JSON.stringify(getNotes(fake.ws).toJSON()) + (await Promise.all([...fake.blobs.values()].map(async (b) => `${b.name} ${b.blob.type} ${Buffer.from(await b.blob.arrayBuffer()).toString('latin1')}`))).join('\n')

let vault = ''
const fetched = vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify({ notes: 1, noteIds: ['server0001'] })))

beforeEach(async () => {
  fake.ws = new Y.Doc()
  fake.docs.clear()
  fake.opened.clear()
  fake.blobs.clear()
  fake.mode = null
  fake.inStep = true
  fake.server = false
  fake.state = 'offline'
  fake.provider = null
  fake.stored = new Y.Doc()
  clearFolderKeys()
  fetched.mockClear()
  vi.stubGlobal('fetch', fetched)
  vault = createFolder(fake.ws, { name: 'Vault' })
  updateFolder(fake.ws, vault, { lock: LOCK as never })
})
const unlock = async () => setFolderKey(vault, await newFolderKey())

describe('added to an ordinary folder', () => {
  it('keeps the file, its title and its details as they are', async () => {
    const [id] = await addFilesToFolder([file('tax.pdf', 'numbers', 'application/pdf')], null)
    const n = listNotes(fake.ws).find((x) => x.id === id)!
    expect(n.title).toBe('tax.pdf')
    expect(n.file).toMatchObject({ name: 'tax.pdf', mime: 'application/pdf', size: 7 })
    expect([...fake.blobs.values()][0].name).toBe('tax.pdf')
  })
  it('sends documents to the server to read', async () => {
    fake.server = true
    const r = await importFiles([file('a.docx', 'words')], null)
    expect(r.noteIds).toEqual(['server0001'])
  })
})

describe('added to an unlocked encrypted folder', () => {
  beforeEach(unlock)

  it('seals a file before it is kept, and leaves its name out of the note list', async () => {
    const [id] = await addFilesToFolder([file('payslip.pdf', 'salary 4417', 'application/pdf')], vault)
    expect([...fake.blobs.values()].map((b) => b.blob.type)).toEqual([SEALED_FILE_MIME])
    expect(await readable()).not.toMatch(/payslip|salary/)
    expect(contentOf(id)).toContain('payslip.pdf')
  })
  it('does so in a folder inside it too', async () => {
    const inner = createFolder(fake.ws, { name: 'Inner', parentId: vault })
    await addFilesToFolder([file('payslip.png', 'salary', 'image/png')], inner)
    expect(await readable()).not.toMatch(/payslip|salary/)
  })
  it('gives a Markdown note no readable title', async () => {
    const id = await noteFromMarkdown('# Secret plan\n\nwords', 'Secret plan.md', vault)
    expect(await readable()).not.toMatch(/Secret/)
    expect(contentOf(id)).toContain('Secret plan')
  })
  it('reads a zip here, its files sealed, and keeps what no note links to', async () => {
    fake.server = true
    const zip = makeZip({ 'Top/Secret.md': 'Secret\n\n![cat](pics/hush.png)', 'Top/pics/hush.png': 'picturebytes', 'Top/Deep/payslip.docx': 'salary' })
    const r = await importFiles([new File([zip], 'all.zip', { type: 'application/zip' })], vault)
    expect(r.errors).toEqual([])
    expect(r.noteIds).toHaveLength(2)
    expect(fetched.mock.calls.filter((c) => String(c[0]).includes('/api/import'))).toEqual([])
    expect(fake.blobs.size).toBe(2)
    expect(await readable()).not.toMatch(/Secret|hush|picturebytes|payslip|salary/)
    expect(r.noteIds.map(contentOf).join()).toMatch(/hush|cat/)
    expect(r.noteIds.map(contentOf).join()).toContain('payslip.docx')
  })
  it('keeps documents as encrypted files instead of sending them to be read', async () => {
    fake.server = true
    const r = await importFiles([file('payslip.docx', 'salary')], vault)
    expect(r).toMatchObject({ sealed: ['payslip.docx'], skipped: [], errors: [] })
    expect(fetched.mock.calls.filter((c) => String(c[0]).includes('/api/import'))).toEqual([])
    expect(await readable()).not.toMatch(/payslip|salary/)
  })
  it('sees that a zip’s folder is an encrypted one here', async () => {
    fake.server = true
    const zip = makeZip({ 'vault/Secret.md': 'Secret', 'Other/Open.md': 'Open' })
    const r = await importFiles([new File([zip], 'all.zip')], null)
    expect(r.errors).toEqual([])
    expect(fetched.mock.calls.filter((c) => String(c[0]).includes('/api/import'))).toEqual([])
    const all = await readable()
    expect(all).not.toMatch(/Secret/)
    expect(all).toMatch(/Open/)
    expect(listFolders(fake.ws).map((f) => f.name).sort()).toEqual(['Other', 'Vault'])
  })
})

describe('a zip the server would unpack differently', () => {
  const imported = () => fetched.mock.calls.filter((c) => String(c[0]).includes('/api/import'))
  beforeEach(async () => {
    await unlock()
    fake.server = true
  })
  it('sees an encrypted folder in Windows paths, and in a zip with no extension', async () => {
    for (const zip of [makeZip({ 'Vault\\Secret.md': 'Secret', 'Other\\Open.md': 'Open' }), makeZip({ 'Vault/Secret.md': 'Secret', 'Other/Open.md': 'Open' })])
      expect((await importFiles([new File([zip], 'export')], null)).errors).toEqual([])
    expect(imported()).toEqual([])
    expect(await readable()).not.toMatch(/Secret/)
  })
  it('is not sent when it can’t be read here', async () => {
    const r = await importFiles([file('broken.zip', 'PK nothing')], null)
    expect(r.errors).toHaveLength(1)
    expect(imported()).toEqual([])
  })
  it('links its notes to each other, also in an encrypted folder', async () => {
    const zip = makeZip({ 'A.md': 'A\n\nsee [[B]]', 'B.md': 'B\n\nsee [[A]]' })
    const r = await importFiles([new File([zip], 'all.zip')], vault)
    expect(contentOf(r.noteIds[0]).toLowerCase()).toContain(`noteid="${r.noteIds[1]}"`)
    expect(contentOf(r.noteIds[1]).toLowerCase()).toContain(`noteid="${r.noteIds[0]}"`)
  })
})

describe('packages', () => {
  /** what you answer when a package is shown */
  const answering = (yes: boolean) => packageAsk.subscribe(() => {
    const { ask } = packageAsk.get()
    if (ask?.kind === 'import') ask.answer(yes)
  })
  const course = async () => {
    const top = createFolder(fake.ws, { name: 'Course' })
    updateFolder(fake.ws, top, { ordered: true })
    const sub = createFolder(fake.ws, { name: 'Week 1', parentId: top })
    const shut = createFolder(fake.ws, { name: 'Answers', parentId: top })
    updateFolder(fake.ws, shut, { lock: { salt: '0', hash: '0', iter: 1 } })
    const zip = makeZip({ 'One.md': 'One\n\nsee [[Two]]\n\n![heart](heart.png)', 'Two.md': 'Two words', 'heart.png': 'picturebytes' })
    await importFiles([new File([zip], 'all.zip')], top)
    await noteFromMarkdown('Lesson', 'Lesson.md', sub)
    await noteFromMarkdown('Answer key', 'Key.md', shut)
    return top
  }
  const packed = async (top: string) => {
    const r = await makePackage(top, { title: 'My course', author: 'Pat', description: '', progress: false })
    return { ...r, file: new File([r.zip as Blob], 'a.zip') }
  }

  it('comes back as a new folder, in order, with its links and files; a locked folder stays out', async () => {
    const top = await course()
    const last = listNotes(fake.ws).filter((n) => n.folderId === top).sort((a, b) => (a.order < b.order ? 1 : -1))[0]
    updateNote(fake.ws, last.id, { pinned: true })
    const p = await packed(top)
    expect([p.notes, p.missing]).toEqual([3, 0])
    expect(Buffer.from(await p.file.arrayBuffer()).toString('latin1')).not.toMatch(/Answer/)
    const had = JSON.stringify(getNotes(fake.ws).toJSON())
    const stop = answering(true)
    const r = await importFiles([p.file], null)
    stop()
    expect(r.errors).toEqual([])
    expect(r.noteIds).toHaveLength(3)
    const now = listFolders(fake.ws).filter((f) => f.name === 'Course')
    expect(now).toHaveLength(2)
    const copy = now.find((f) => f.id !== top)!
    expect([copy.ordered, copy.fromPackage]).toEqual([true, true])
    const inOrder = (id: string) => listNotes(fake.ws).filter((n) => n.folderId === id).sort((a, b) => (a.order < b.order ? -1 : 1)).map((n) => n.title)
    expect(inOrder(copy.id)).toEqual(inOrder(top))
    const [one, two] = ['One', 'Two'].map((t) => r.noteIds.find((id) => contentOf(id).includes(`>${t}`))!)
    expect(contentOf(one).toLowerCase()).toContain(`noteid="${two}"`)
    const [pic] = noteFileIds(fake.docs.get(noteDocName(one))!)
    expect(await (await attachmentBlob(pic))!.text()).toBe('picturebytes')
    for (const [id, n] of Object.entries(JSON.parse(had))) expect(getNotes(fake.ws).get(id)!.toJSON()).toEqual(n)
  })
  it('of a part of something read in order is in order too', async () => {
    await course()
    const p = await packed(listFolders(fake.ws).find((f) => f.name === 'Week 1')!.id)
    const stop = answering(true)
    await importFiles([p.file], null)
    stop()
    expect(listFolders(fake.ws).filter((f) => f.name === 'Week 1').map((f) => f.ordered).sort()).toEqual([false, true])
  })
  it('makes nothing when you say no, or when it is damaged', async () => {
    const top = await course()
    const p = await packed(top)
    const before = listNotes(fake.ws).length
    const stop = answering(false)
    expect(await importFiles([p.file], null)).toMatchObject({ notes: 0, cancelled: true, errors: [] })
    stop()
    const bad = makeZip({ 'nodaro-package.json': JSON.stringify({ format: 'nodaro-package', version: 1, folders: [{ id: 'f', name: 'F' }], notes: [{ id: 'n', folder: 'f', title: 'Gone' }] }) })
    fake.server = true
    expect((await importFiles([new File([bad], 'b.zip')], null)).errors.join()).toMatch(/damaged/)
    expect(fetched.mock.calls.filter((c) => String(c[0]).includes('/api/import'))).toEqual([])
    expect(listNotes(fake.ws)).toHaveLength(before)
  })
  /** changes the note with this text, as the editor would */
  const write = (id: string, text: string) => {
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText(text)])
    getContent(fake.docs.get(noteDocName(id))!).push([p])
  }
  /** the newest folder of this name, and its notes by their text */
  const importedCourse = (top: string) => listFolders(fake.ws).find((f) => f.name === 'Course' && f.id !== top)!
  const noteIn = (folder: string, text: string) => listNotes(fake.ws).filter((n) => n.folderId === folder && !n.trashedAt && contentOf(n.id).includes(`>${text}`))
  const updating = (folder: string) => packageAsk.subscribe(() => {
    const { ask } = packageAsk.get()
    if (ask?.kind === 'import') ask.answer(folder)
  })
  const later = async (top: string) => {
    await new Promise((r) => setTimeout(r, 2))
    return packed(top)
  }
  it('updates what only the author changed, and never what you did', async () => {
    const top = await course()
    const stop = answering(true)
    await importFiles([(await packed(top)).file], null)
    stop()
    const mine = importedCourse(top)
    const [one] = noteIn(mine.id, 'One')
    const [two] = noteIn(mine.id, 'Two')
    const [pic] = noteFileIds(fake.docs.get(noteDocName(one.id))!)
    write(two.id, 'my own words')
    const blobs = fake.blobs.size

    // the author: both notes get more, and there's a new one between
    write(noteIn(top, 'One')[0].id, 'More on one')
    write(noteIn(top, 'Two')[0].id, 'More on two')
    const fresh = await noteFromMarkdown('Three', 'Three.md', top)
    const order = listNotes(fake.ws).filter((n) => n.folderId === top && n.id !== fresh).map((n) => n.order).sort()
    updateNote(fake.ws, fresh, { order: `${order[0]}V` })
    const p = await later(top)
    const go = updating(mine.id)
    const r = await importFiles([p.file], null)
    expect(r.errors).toEqual([])
    expect(r.updated!.join()).toMatch(/1 note got the new text.*1 new note.*1 note you changed stays/)
    expect(contentOf(one.id)).toContain('More on one')
    expect(noteFileIds(fake.docs.get(noteDocName(one.id))!)).toEqual([pic])
    expect(fake.blobs.size).toBe(blobs)
    expect(contentOf(two.id)).toContain('my own words')
    expect(contentOf(two.id)).not.toContain('More on two')
    const beside = noteIn(mine.id, 'Two').find((n) => n.id !== two.id)!
    expect(contentOf(beside.id)).toMatch(/\(new version\).*More on two/)
    const shown = () => listNotes(fake.ws).filter((n) => n.folderId === mine.id).sort((a, b) => (a.order < b.order ? -1 : 1)).map((n) => n.id)
    expect(shown().indexOf(beside.id)).toBe(shown().indexOf(two.id) + 1)
    expect(shown()[1]).toBe(noteIn(mine.id, 'Three')[0].id)

    // the same one again changes nothing
    const before = JSON.stringify(getNotes(fake.ws).toJSON())
    await importFiles([p.file], null)
    expect(JSON.stringify(getNotes(fake.ws).toJSON())).toBe(before)

    // not in step with the server: nothing is written over
    fake.inStep = false
    write(noteIn(top, 'One')[0].id, 'Later on one')
    const behind = await later(top)
    expect((await importFiles([behind.file], null)).errors.join()).toMatch(/in step/)
    expect(contentOf(one.id)).not.toContain('Later on one')
    fake.inStep = true

    // next: the one beside yours goes on, what you deleted stays deleted, what the author took out stays
    updateNote(fake.ws, one.id, { trashedAt: 1 })
    write(noteIn(top, 'One')[0].id, 'Even more on one')
    write(noteIn(top, 'Two')[0].id, 'Even more on two')
    updateNote(fake.ws, fresh, { trashedAt: 1 })
    const count = listNotes(fake.ws).length
    const last = await later(top)
    const again = await importFiles([last.file], null)
    expect(again.errors).toEqual([])
    expect(listNotes(fake.ws)).toHaveLength(count)
    expect(contentOf(beside.id)).toContain('Even more on two')
    expect(contentOf(two.id)).not.toContain('more on two')
    expect(contentOf(one.id)).not.toContain('Even more')
    expect(noteIn(mine.id, 'Three')).toHaveLength(1)
    // put back, it can have the new text after all
    updateNote(fake.ws, one.id, { trashedAt: null })
    await importFiles([last.file], null)
    go()
    expect(contentOf(one.id)).toContain('Even more')
  })
  it('makes a new read-only folder read-only, and says when only fields are new', async () => {
    const top = await course()
    const stop = answering(true)
    await importFiles([(await packed(top)).file], null)
    stop()
    const mine = importedCourse(top)
    const week = createFolder(fake.ws, { name: 'Week 2', parentId: top })
    updateFolder(fake.ws, week, { readOnly: true })
    await noteFromMarkdown('Later', 'Later.md', week)
    updateFolder(fake.ws, top, { fields: [{ id: 'f1', name: 'Hours', kind: 'number' }] })
    const go = updating(mine.id)
    const r = await importFiles([(await later(top)).file], null)
    go()
    expect(r.updated!.join()).toMatch(/1 new note; 2 folders or trackers/)
    expect(listFolders(fake.ws).find((f) => f.parentId === mine.id && f.name === 'Week 2')).toMatchObject({ readOnly: true, fromPackage: true })
    expect(listFolders(fake.ws).find((f) => f.id === mine.id)!.fields.map((f) => f.name)).toEqual(['Hours'])
  })
  it('doesn’t go back to an older version, or into another package’s folder', async () => {
    const top = await course()
    const old = await packed(top)
    const stop = answering(true)
    await importFiles([(await later(top)).file], null)
    stop()
    let go = updating(importedCourse(top).id)
    expect((await importFiles([old.file], null)).errors.join()).toMatch(/older version/)
    go()
    go = updating(top)
    expect((await importFiles([old.file], null)).errors.join()).toMatch(/wasn’t made from/)
    go()
  })
  it('updates in an encrypted folder with nothing readable, and not while it is locked', async () => {
    const top = await course()
    await unlock()
    const before = new Set([...listNotes(fake.ws).map((n) => n.id), ...fake.blobs.keys()])
    const stop = answering(true)
    await importFiles([(await packed(top)).file], vault)
    stop()
    const mine = importedCourse(top)
    const one = listNotes(fake.ws).find((n) => n.folderId === mine.id && contentOf(n.id).includes('>One'))!
    write(noteIn(top, 'One')[0].id, 'Hush hush')
    const p = await later(top)
    clearFolderKeys()
    const go = updating(mine.id)
    expect((await importFiles([p.file], null)).updated!.join()).toMatch(/can’t be updated now/)
    expect(contentOf(one.id)).not.toContain('Hush')
    await unlock()
    await importFiles([p.file], null)
    go()
    expect(contentOf(one.id)).toContain('Hush')
    expect(listNotes(fake.ws).filter((n) => !before.has(n.id)).every((n) => n.title === 'Encrypted note')).toBe(true)
    expect([...fake.blobs.values()].filter((b) => !before.has(b.id)).every((b) => b.blob.type === SEALED_FILE_MIME)).toBe(true)
  })
  it('is sealed in an encrypted folder', async () => {
    const p = await packed(await course())
    await unlock()
    const before = new Set([...listNotes(fake.ws).map((n) => n.id), ...fake.blobs.keys()])
    const stop = answering(true)
    const r = await importFiles([p.file], vault)
    stop()
    expect(r.errors).toEqual([])
    expect(listNotes(fake.ws).filter((n) => !before.has(n.id)).map((n) => n.title)).toEqual(['Encrypted note', 'Encrypted note', 'Encrypted note'])
    expect([...fake.blobs.values()].filter((b) => !before.has(b.id)).map((b) => b.blob.type)).toEqual([SEALED_FILE_MIME])
  })
})

it('never shows a file that could run scripts in a tab of the app', () => {
  for (const bad of ['text/html', 'TEXT/HTML; charset=utf-8', 'application/xhtml+xml', 'image/svg+xml', 'text/xml', 'text/javascript', 'application/zip', '']) expect(tabType(bad)).toBeNull()
  expect(['application/pdf', 'image/png', 'video/mp4', 'text/csv'].map(tabType)).toEqual(['application/pdf', 'image/png', 'video/mp4', 'text/plain;charset=utf-8'])
})

describe('added to a locked encrypted folder', () => {
  it('is refused, with nothing made or sent', async () => {
    fake.server = true
    await expect(addFilesToFolder([file('a.pdf', 'x')], vault)).rejects.toThrow(/locked/)
    await expect(noteFromMarkdown('x', 'a.md', vault)).rejects.toThrow(/locked/)
    const zip = makeZip({ 'Open/Open.md': 'Open', 'Vault/Secret.md': 'Secret' })
    const r = await importFiles([file('a.docx', 'x'), new File([zip], 'all.zip')], vault)
    expect(r.errors).toHaveLength(2)
    expect((await importFiles([new File([zip], 'all.zip')], null)).errors).toHaveLength(1)
    expect(listNotes(fake.ws)).toEqual([])
    expect(listFolders(fake.ws)).toHaveLength(1)
    expect(fake.blobs.size).toBe(0)
    expect(fetched).not.toHaveBeenCalled()
  })
  it('leaves no empty note when it locks midway', async () => {
    await unlock()
    // (the key went while the note was opening: its mode still says unlocked)
    fake.mode = () => ({ kind: 'sealed', folder: vault, unlocked: true })
    await expect(addFilesToFolder([file('a.pdf', 'x')], vault)).rejects.toThrow(/locked/)
    expect(listNotes(fake.ws)).toEqual([])
  })
})

describe('titles and copies', () => {
  const plainNote = (title: string, folderId: string | null = null) => {
    const id = createNote(fake.ws, { title, folderId })
    const doc = new Y.Doc()
    fake.docs.set(noteDocName(id), doc)
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText(title)])
    const item = new Y.XmlElement('taskItem')
    item.setAttribute(AI_ATTRS.id, 'todo1')
    item.insert(0, [new Y.XmlElement('paragraph')])
    const list = new Y.XmlElement('taskList')
    list.insert(0, [item])
    getContent(doc).insert(0, [p, list])
    return id
  }
  const details = async (id: string) => {
    const n = listNotes(fake.ws).find((x) => x.id === id)!
    return n.sealedMeta && (await openMeta(folderKey(vault)!, id, n.sealedMeta))
  }
  const only = (not: string[]) => listNotes(fake.ws).find((n) => !not.includes(n.id))!.id

  it('of a note made for moved to-dos are sealed', async () => {
    await unlock()
    const from = plainNote('Prompts')
    expect(await moveToNote(from, ['todo1'], { newTitle: 'Secret backlog', folderId: vault })).toBe(1)
    expect(await readable()).not.toMatch(/Secret/)
    const id = only([from])
    expect((await details(id))?.title).toBe('Secret backlog')
    expect(contentOf(id)).toContain('Secret backlog')
  })
  it('leave the to-dos where they are when the folder is locked', async () => {
    const from = plainNote('Prompts')
    expect(await moveToNote(from, ['todo1'], { newTitle: 'Secret backlog', folderId: vault })).toBe(0)
    expect(contentOf(from)).toContain('todo1')
    expect(listNotes(fake.ws)).toHaveLength(1)
  })
  it('of a meeting and a note from a template are sealed', async () => {
    await unlock()
    const t = plainNote('Secret form')
    const made = await newNoteFromTemplate(t, vault)
    fake.ws.getMap('notes').delete(t)
    const meeting = await startMeeting(vault)
    expect(await readable()).not.toMatch(/Secret|Meeting/)
    expect((await details(made))?.title).toBe('Secret form')
    expect((await details(meeting))?.title).toMatch(/^Meeting/)
  })
  it('a copy of a file note keeps the file’s details, sealed', async () => {
    await unlock()
    const [id] = await addFilesToFolder([file('payslip.pdf', 'salary', 'application/pdf')], vault)
    const was = (await details(id))!
    expect(was.file).toEqual({ name: 'payslip.pdf', mime: 'application/pdf', size: 6 })
    fake.opened.set(id, was)
    const copy = await duplicateNote(id)
    expect((await details(copy))?.file).toEqual(was.file)
    expect(await readable()).not.toMatch(/payslip|application.pdf/)
  })
  it('a template made from an encrypted note stays encrypted, and so does a note made from it', async () => {
    await unlock()
    const [id] = await addFilesToFolder([file('payslip.pdf', 'salary', 'application/pdf')], vault)
    fake.opened.set(id, (await details(id))!)
    const t = await saveAsTemplate(id)
    expect(listNotes(fake.ws).find((n) => n.id === t)).toMatchObject({ template: true, folderId: vault })
    const n = await newNoteFromTemplate(t, null)
    expect(listNotes(fake.ws).find((x) => x.id === n)?.folderId).toBe(vault)
    expect(await readable()).not.toMatch(/payslip/)
  })
  it('a plain copy is as before', async () => {
    const [id] = await addFilesToFolder([file('tax.pdf', 'x', 'application/pdf')], null)
    const c = await duplicateNote(id)
    expect(listNotes(fake.ws).find((n) => n.id === c)).toMatchObject({ title: 'tax.pdf', file: { name: 'tax.pdf', size: 1 } })
    await expect(newNoteFromTemplate(id, vault)).rejects.toThrow(/locked/)
  })

  const daysIn = (folder: string) => void fake.ws.getMap('settings').set('dailyFolderId', folder)
  const asDaily = (id: string) => updateNote(fake.ws, id, { template: true, title: 'Daily note' })

  describe('daily notes', () => {
    const DAY = '2026-12-25'
    const note = (id: string) => listNotes(fake.ws).find((n) => n.id === id)!

    it('are made once a day, with the day as heading', async () => {
      const [a, b] = await Promise.all([openDay(DAY), openDay(DAY)])
      expect(a).toBe(b)
      expect(await openDay(DAY)).toBe(a)
      expect(listNotes(fake.ws)).toHaveLength(1)
      expect(note(a)).toMatchObject({ daily: DAY, title: dailyTitle(DAY), sealedMeta: null })
      expect(contentOf(a)).toContain(dailyTitle(DAY))
    })
    it('are sealed from the start in an encrypted folder', async () => {
      await unlock()
      daysIn(vault)
      const seen: unknown[] = []
      getNotes(fake.ws).observeDeep(() => seen.push(JSON.stringify(getNotes(fake.ws).toJSON())))
      const id = await openDay(DAY)
      expect(seen.join()).not.toContain('December')
      expect(note(id)).toMatchObject({ daily: DAY, folderId: vault })
      expect((await details(id))?.title).toBe(dailyTitle(DAY))
    })
    it('are not made in a locked folder, but one that is there opens', async () => {
      daysIn(vault)
      await expect(openDay(DAY)).rejects.toThrow(/locked/)
      expect(listNotes(fake.ws)).toEqual([])
      await unlock()
      const id = await openDay(DAY)
      clearFolderKeys()
      expect(await openDay(DAY)).toBe(id)
    })
    it('start from an encrypted template in an encrypted folder, never in a readable one', async () => {
      await unlock()
      // (saved as a template, not made from one: that would fill {{weekday}} in with today's)
      const t = await saveAsTemplate(plainNote('Secret plan {{weekday}}', vault))
      const sealedMeta = await sealMeta(folderKey(vault)!, vault, t, { title: 'Daily note', snippet: '', tags: [], links: [], due: [] })
      updateNote(fake.ws, t, { template: true, sealedMeta })
      const open = await openDay(DAY)
      expect(contentOf(open)).not.toContain('Secret')
      daysIn(vault)
      expect(contentOf(await openDay('2026-12-26'))).toContain('Secret plan Saturday')
    })
    it('are one when another device makes the same day meanwhile', async () => {
      await unlock()
      daysIn(vault)
      const made = openDay(DAY)
      const other = createNote(fake.ws, { folderId: vault, title: 'Encrypted note' })
      updateNote(fake.ws, other, { daily: DAY })
      expect(await made).toBe(other)
      expect(listNotes(fake.ws)).toHaveLength(1)
    })
    it('wait for the note list, and are not made before it ever arrived', async () => {
      await unlock()
      fake.server = true
      fake.state = 'connecting'
      fake.provider = { isSynced: false }
      const made = openDay(DAY)
      // (it arrives: the folder is an encrypted one)
      setTimeout(() => {
        daysIn(vault)
        fake.provider = { isSynced: true }
      }, 150)
      expect(note(await made).folderId).toBe(vault)
      fake.ws = new Y.Doc()
      fake.state = 'offline'
      fake.provider = { isSynced: false }
      await expect(openDay(DAY)).rejects.toThrow(/arrived/)
      expect(listFolders(fake.ws)).toEqual([])
    })
    it('get the day as heading when the template has nothing in it here', async () => {
      asDaily(createNote(fake.ws, {}))
      expect(contentOf(await openDay(DAY))).toContain(dailyTitle(DAY))
    })
    describe('left empty by a locked folder', () => {
      const left = async () => {
        const id = createNote(fake.ws, { folderId: vault, title: dailyTitle(DAY) })
        updateNote(fake.ws, id, { daily: DAY })
        const { sync } = await import('./sync')
        const real = sync.open.bind(sync)
        const open = vi.spyOn(sync, 'open').mockImplementation(((name: string) => {
          const o = real(name)
          return { ...o, handle: { ...o.handle, settle: async () => {}, stored: fake.stored, sealed: name === noteDocName(id) ? {} : null } }
        }) as never)
        return { id, open }
      }
      it('get what they should have started with', async () => {
        await unlock()
        const { id, open } = await left()
        await fillIfLeftEmpty(id, DAY)
        await fillIfLeftEmpty(id, DAY)
        open.mockRestore()
        expect(contentOf(id).split(dailyTitle(DAY))).toHaveLength(2)
      })
      it('get the template', async () => {
        await unlock()
        asDaily(plainNote('Form {{weekday}}'))
        const { id, open } = await left()
        await fillIfLeftEmpty(id, DAY).finally(() => open.mockRestore())
        expect(contentOf(id)).toContain('Form Friday')
        expect(listNotes(fake.ws)).toHaveLength(2)
      })
      it('stay as they are when their text is here but not opened yet', async () => {
        await unlock()
        const { id, open } = await left()
        getSealed(fake.stored).push([new Uint8Array([1])])
        await fillIfLeftEmpty(id, DAY).finally(() => open.mockRestore())
        expect(contentOf(id)).toBe('')
      })
      it('stay as they are once something was written, or while locked', async () => {
        const { id, open } = await left()
        await fillIfLeftEmpty(id, DAY)
        expect(fake.docs.has(noteDocName(id))).toBe(false)
        await unlock()
        const written = new Y.Doc()
        fake.docs.set(noteDocName(id), written)
        const content = getContent(written)
        content.insert(0, [new Y.XmlElement('paragraph')])
        content.delete(0, 1)
        await fillIfLeftEmpty(id, DAY).finally(() => open.mockRestore())
        expect(contentOf(id)).toBe('')
      })
    })
  })

  describe('with a picture that was never uploaded', () => {
    const withPicture = (pic: string) => {
      const id = plainNote('Form {{weekday}}')
      const img = new Y.XmlElement('image')
      img.setAttribute('attachmentId', pic)
      getContent(fake.docs.get(noteDocName(id))!).push([img])
      return id
    }
    const filesOf = (id: string) => noteFileIds(fake.docs.get(noteDocName(id))!)
    const words = async (id: string) => (await attachmentBlob(id))?.text()

    it('copies a piece’s picture into encryption and keeps encrypted pieces out of plain notes', async () => {
      await unlock()
      const pic = await addAttachment(new Blob(['a cat'], { type: 'image/png' }), 'cat.png')
      const t = withPicture(pic)
      updateNote(fake.ws, t, { template: true, piece: true })
      const target = await newNoteFromTemplate(t, vault)
      let own = ''
      await copyPiece(t, target, copy => {
        own = noteFileIds(copy)[0]
        expect(getContent(copy).toString()).not.toContain('{{')
      })
      expect(own).not.toBe(pic)
      expect(fake.blobs.get(own)!.blob.type).toBe(SEALED_FILE_MIME)
      expect(filesOf(t)).toEqual([pic])
      updateNote(fake.ws, target, { template: true, piece: true })
      const insert = vi.fn()
      await expect(copyPiece(target, t, insert)).rejects.toThrow(/available/)
      expect(insert).not.toHaveBeenCalled()
    })

    it('a note from a template in an encrypted folder gets its own, and the template keeps its', async () => {
      await unlock()
      const pic = await addAttachment(new Blob(['a cat'], { type: 'image/png' }), 'cat.png')
      const t = withPicture(pic)
      const n = await newNoteFromTemplate(t, vault)
      const [own] = filesOf(n)
      expect(own).not.toBe(pic)
      expect(contentOf(n)).not.toContain('{{')
      expect(fake.blobs.get(own)!.blob.type).toBe(SEALED_FILE_MIME)
      expect(fake.blobs.get(own)).toMatchObject({ pending: false })
      // the new note's own sealing finds nothing to do
      const sealer = new FileSealer(fake.docs.get(noteDocName(n))!, vault)
      await sealer.run()
      sealer.destroy()
      expect(filesOf(n)).toEqual([own])
      expect(filesOf(t)).toEqual([pic])
      expect(contentOf(t)).toContain('{{weekday}}')
      expect(await words(pic)).toBe('a cat')
      expect(await words(own)).toBe('a cat')
    })
    it('so does a daily note', async () => {
      await unlock()
      daysIn(vault)
      const pic = await addAttachment(new Blob(['a cat'], { type: 'image/png' }), 'cat.png')
      asDaily(withPicture(pic))
      const day = await openDay('2026-12-25')
      expect(contentOf(day)).toContain('Form Friday')
      expect(filesOf(day)[0]).not.toBe(pic)
      expect(await words(filesOf(day)[0])).toBe('a cat')
      expect(await words(pic)).toBe('a cat')
    })
    it('leaves no copy behind when the note can’t be made', async () => {
      await unlock()
      const t = withPicture(await addAttachment(new Blob(['a cat'], { type: 'image/png' }), 'cat.png'))
      const { sync } = await import('./sync')
      const real = sync.open.bind(sync)
      const open = vi.spyOn(sync, 'open').mockImplementation(((name: string) => {
        const o = real(name)
        return name === noteDocName(t) ? o : { ...o, handle: { ...o.handle, mode: { kind: 'sealed', folder: vault, unlocked: true } } }
      }) as never)
      await expect(newNoteFromTemplate(t, vault).finally(() => open.mockRestore())).rejects.toThrow(/locked/)
      expect(fake.blobs.size).toBe(1)
    })
    it('keeps the copies once the note is written, and a daily note that fails is not left empty', async () => {
      await unlock()
      const t = withPicture(await addAttachment(new Blob(['a cat'], { type: 'image/png' }), 'cat.png'))
      const put = vi.spyOn(fake.blobs, 'set')
      // the copy is stored, but not marked released
      const real = Map.prototype.set
      put.mockImplementation(function (this: typeof fake.blobs, k, v) {
        if ((v as { pending?: boolean }).pending === false) throw new Error('No room left')
        return real.call(fake.blobs, k, v) as typeof fake.blobs
      })
      const n = await newNoteFromTemplate(t, vault)
      expect(fake.blobs.has(filesOf(n)[0])).toBe(true)
      // nothing can be stored
      put.mockImplementation(() => {
        throw new Error('No room left')
      })
      asDaily(t)
      daysIn(vault)
      const before = listNotes(fake.ws).length
      await expect(openDay('2026-12-25')).rejects.toThrow('No room left')
      expect(listNotes(fake.ws)).toHaveLength(before)
      put.mockRestore()
    })
    it('shares what is sealed under the same folder’s key already', async () => {
      await unlock()
      const sid = await addSealedAttachment(new Blob(['a cat'], { type: 'image/png' }), 'cat.png', vault, folderKey(vault)!)
      const n = await newNoteFromTemplate(withPicture(sid), vault)
      expect(filesOf(n)).toEqual([sid])
      expect(fake.blobs.size).toBe(1)
    })
  })
})
