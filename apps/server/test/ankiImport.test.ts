import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { readAnkiPackage } from '../src/ankiImport'
import { Store } from '../src/store'
import { writeZip } from '../src/zip'

/** A tiny collection: two notes in "Myths::Greek gods", the first reviewed (10-day interval). */
function collection(newer: boolean): Buffer {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE col (id integer primary key, crt integer, decks text);
    CREATE TABLE notes (id integer primary key, flds text);
    CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, type integer, queue integer, due integer, ivl integer, factor integer, data text);`)
  if (newer) db.exec('CREATE TABLE decks (id integer primary key, name text)')
  db.prepare('INSERT INTO col VALUES (1, ?, ?)').run(1_700_000_000, newer ? '{}' : JSON.stringify({ 5: { name: 'Myths::Greek gods' } }))
  if (newer) db.prepare('INSERT INTO decks VALUES (5, ?)').run('Myths\x1fGreek gods')
  db.prepare('INSERT INTO notes VALUES (1, ?)').run(['Ares (4)', 'Is the god / goddess of...', 'War<br><img src="ares.jpg">', '<img src="gone.png">'].join('\x1f'))
  db.prepare('INSERT INTO notes VALUES (2, ?)').run(['The {{c1::Nile}} river', ''].join('\x1f'))
  db.prepare('INSERT INTO cards VALUES (1, 1, 5, 0, 2, 2, 100, 200, 1900, ?)').run(newer ? '{"s":180.5,"d":7.25,"lrt":1690000000}' : '')
  db.prepare('INSERT INTO cards VALUES (2, 2, 5, 0, 0, 0, 1, 0, 0, NULL)').run()
  return db.serialize()
}

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])

function store() {
  return new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'anki-')))
}

/** protobuf MediaEntries with one entry named `name` */
function mediaList(name: string): Buffer {
  const n = Buffer.from(name)
  const entry = Buffer.concat([Buffer.from([0x0a, n.length]), n])
  return zlib.zstdCompressSync(Buffer.concat([Buffer.from([0x0a, entry.length]), entry]))
}

describe('readAnkiPackage', () => {
  for (const newer of [false, true]) {
    it(`reads every field, pictures and progress (${newer ? 'anki21b' : 'legacy'} package)`, () => {
      const s = store()
      const apkg = newer
        ? writeZip([
            { name: 'collection.anki2', data: Buffer.from('old') },
            { name: 'collection.anki21b', data: zlib.zstdCompressSync(collection(true)) },
            { name: 'media', data: mediaList('ares.jpg') },
            { name: '0', data: zlib.zstdCompressSync(JPG) },
          ])
        : writeZip([
            { name: 'collection.anki2', data: collection(false) },
            { name: 'media', data: Buffer.from(JSON.stringify({ 0: 'ares.jpg' })) },
            { name: '0', data: JPG },
          ])
      const r = readAnkiPackage(s, apkg)
      expect(r.title).toBe('Greek gods')
      expect(r.notes).toBe(2)
      expect(r.pictures).toBe(1)
      expect(r.missing).toBe(1)
      const [ares, nile] = r.cards
      expect(ares.front).toBe('Ares (4)')
      expect(ares.back).toBe('Is the god / goddess of...\n\nWar')
      expect(ares.backImgs).toHaveLength(1)
      expect(s.getAttachment(ares.backImgs![0])?.mime).toBe('image/jpeg')
      expect(fs.readFileSync(s.blobPath(ares.backImgs![0]))).toEqual(JPG)
      expect(ares.box).toBe(5)
      // its own numbers, or its interval and ease (how hard it is)
      expect(ares.mem).toEqual(newer ? { s: 180.5, d: 7.25, at: 1_690_000_000_000 } : { s: 200, d: 7.5, at: (1_700_000_000 - 100 * 86_400) * 1000 })
      expect(ares.due).toBe((1_700_000_000 + 100 * 86_400) * 1000)
      expect(nile).toMatchObject({ front: 'The […] river', back: 'The Nile river' })
      expect(nile.box).toBeUndefined()
    })
  }
  it('says when the file is not a package', () => {
    expect(() => readAnkiPackage(store(), Buffer.from('hello'))).toThrow(/Anki package/)
  })
})
