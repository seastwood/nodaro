import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { createFolder, extractNote, fieldsFor, getContent, listFolders, newFolderKey, noteFields, openMeta, restoreNoteContent, SealedNote, sealMeta, unsealNote, updateFolder, type FieldDef } from '../src'
import { compareFields, fieldLines, fieldMatches, fieldText, frontMatter, parseNumber, readFieldDefs, setNoteField } from '../src/fields'
import { packNote, readManifest, unpackNote } from '../src/packages'

const status: FieldDef = { id: 'f1', name: 'Status', kind: 'choice', choices: ['Wanted', 'Ordered', 'Here'] }
const price: FieldDef = { id: 'f2', name: 'Price', kind: 'number', unit: '$' }
const bought: FieldDef = { id: 'f3', name: 'Bought', kind: 'date' }
const from: FieldDef = { id: 'f4', name: 'From', kind: 'link' }
const good: FieldDef = { id: 'f5', name: 'Yes', kind: 'check' }
const all = [status, price, bought, from, good]

const note = (title = 'Fern') => {
  const doc = new Y.Doc()
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(title)])
  getContent(doc).insert(0, [p])
  return doc
}
const filled = () => {
  const doc = note()
  setNoteField(doc, price, 1250.5)
  setNoteField(doc, status, 'Ordered')
  setNoteField(doc, bought, '2027-01-02')
  setNoteField(doc, from, { note: 'shop1', title: 'The "Shop"' })
  setNoteField(doc, good, true)
  return doc
}

describe('fields of a folder’s notes', () => {
  it('a subfolder’s notes have those of the folders it’s in, without removed ones', () => {
    const ws = new Y.Doc()
    const a = createFolder(ws, { name: 'Gear' })
    const b = createFolder(ws, { name: 'Ropes', parentId: a })
    updateFolder(ws, a, { fields: [status, { ...price, off: true }] })
    updateFolder(ws, b, { fields: [bought] })
    expect(fieldsFor(listFolders(ws), b).map((d) => d.name)).toEqual(['Status', 'Bought'])
    expect(fieldsFor(listFolders(ws), a).map((d) => d.name)).toEqual(['Status'])
    expect(fieldsFor(listFolders(ws), null)).toEqual([])
  })
  it('keeps only what a field can have, in the same order on every device', () => {
    const doc = note()
    expect(noteFields(doc)).toEqual({})
    setNoteField(doc, price, 'cheap')
    setNoteField(doc, bought, '2027-02-30')
    expect(noteFields(doc)).toEqual({})
    const [x, y] = [filled(), note()]
    for (const d of [...all].reverse()) setNoteField(y, d, noteFields(x)[d.id])
    expect(JSON.stringify(noteFields(y))).toBe(JSON.stringify(noteFields(x)))
    setNoteField(x, price, null)
    expect(noteFields(x).f2).toBeUndefined()
  })
  it('are found by search and count as links, but aren’t the title or first words', () => {
    const ex = extractNote(filled())
    expect(ex).toMatchObject({ title: 'Fern', snippet: '', links: ['shop1'] })
    expect(ex.text).toContain('Ordered')
    const empty = new Y.Doc()
    setNoteField(empty, status, 'Here')
    expect(extractNote(empty).title).toBe('')
  })
  it('reads and writes numbers', () => {
    expect(['1,250.50', '$20', '3,5', '1.250,5', '1,200', '-4', '12 kg', 'x', '1-2'].map((s) => parseNumber(s, 'kg'))).toEqual([1250.5, 20, 3.5, 1250.5, 1200, -4, 12, null, null])
    expect(fieldText(price, -1250.5)).toBe('-$1,250.50')
    expect(fieldText({ ...price, unit: 'kg' }, 3)).toBe('3 kg')
  })
  it('go in Markdown as front matter', () => {
    const v = noteFields(filled())
    expect(frontMatter(all, v)).toBe('---\nStatus: "Ordered"\nPrice: 1250.5\nBought: 2027-01-02\nFrom: "[[The \\"Shop\\"]]"\n"Yes": true\n---\n\n')
    expect(frontMatter([status, { ...bought, name: 'status' }], v)).toContain('status 2: 2027-01-02')
    expect(frontMatter(all, {})).toBe('')
    expect(fieldLines(all, v)).toEqual(['Status: Ordered', 'Price: $1,250.50', 'Bought: 2027-01-02', 'From: The "Shop"', 'Yes: Yes'])
  })
  it('sort by the order of the choices, with empty ones last either way', () => {
    const sort = (d: FieldDef, v: unknown[], r = false) => [...v].sort((a, b) => compareFields(d, a, b, r))
    expect(sort(status, ['Here', undefined, 'Wanted', 'Gone', 'Ordered'])).toEqual(['Wanted', 'Ordered', 'Here', 'Gone', undefined])
    expect(sort(price, [3, undefined, 20], true)).toEqual([20, 3, undefined])
  })
  it('filter', () => {
    expect(fieldMatches(status, undefined, { is: '' })).toBe(true)
    expect(fieldMatches(status, 'Here', { is: 'Ordered' })).toBe(false)
    expect(fieldMatches(good, undefined, { is: 'no' })).toBe(true)
    expect(fieldMatches(price, 20, { from: '$10', to: '20' })).toBe(true)
    expect(fieldMatches(price, undefined, { from: '1' })).toBe(false)
    expect(fieldMatches(price, 5, { from: '-' })).toBe(true)
    expect(fieldMatches(bought, '2027-01-02', { from: '2027-01-03' })).toBe(false)
  })
  it('come back with a version that had them, and stay with one from before', () => {
    const now = filled()
    restoreNoteContent(now, note('Old'))
    expect(noteFields(now).f1).toBe('Ordered')
    const old = note()
    setNoteField(old, status, 'Wanted')
    restoreNoteContent(now, old)
    expect(noteFields(now)).toEqual({ f1: 'Wanted' })
  })
  it('are sealed in an encrypted note, and readable again when it’s moved out', async () => {
    const key = await newFolderKey()
    const stored = filled()
    const open = new Y.Doc()
    const sealed = new SealedNote(stored, open, key, 'box', 'n1')
    await sealed.ready
    expect(noteFields(open).f1).toBe('Ordered')
    expect(noteFields(stored)).toEqual({})
    await sealed.destroy()
    expect(await unsealNote(stored, key, 'n1')).toBe(true)
    expect(noteFields(stored).f2).toBe(1250.5)
    const meta = await sealMeta(key, 'box', 'n1', { title: 'Fern', snippet: '', tags: [], links: [], due: [], fields: noteFields(stored) })
    expect((await openMeta(key, 'n1', meta))?.fields?.f1).toBe('Ordered')
  })
  it('go along in a package; a link out of it doesn’t', () => {
    const packed = packNote(filled(), { progress: false, notes: new Set(), trackers: new Set() })
    const doc = new Y.Doc()
    Y.applyUpdate(doc, unpackNote(packed, new Map()))
    expect(noteFields(doc)).toEqual({ f1: 'Ordered', f2: 1250.5, f3: '2027-01-02', f5: true })
    const m = readManifest(JSON.stringify({ format: 'nodaro-package', version: 1, folders: [{ id: 'aaaaaaaa', name: 'Gear', fields: [status, { id: 'x', name: '', kind: 'text' }, { id: 'y', name: 'Odd', kind: 'script' }] }], notes: [] }))
    expect(m.folders[0].fields).toEqual([status])
    expect(readFieldDefs('no')).toEqual([])
  })
})
