import crypto from 'node:crypto'
import zlib from 'node:zlib'
import Database from 'better-sqlite3'
import { MAX_CARDS, boxFor, cardFromAnki, cardMemory, newId, type CardMemory, type Flashcard } from '@nodaro/core'
import type { Store } from './store'
import { readZip, type ZipEntry } from './zip'

/**
 * Flash cards from an Anki package (.apkg / .colpkg), with their pictures and progress
 * (http.ts POST /api/flashcards/anki; web: editor/flashcards.tsx Import)
 * ====================================================================================
 *
 * A package is a zip: the collection (an SQLite database – `collection.anki21b` is
 * zstd-compressed, older ones are `collection.anki21` / `.anki2`), a `media` list and the
 * media files themselves, named 0, 1, 2… Newer packages compress the list (protobuf) and
 * each file with zstd too.
 *
 * Each note becomes one card with all of its fields (core: cardFromAnki). Its pictures are
 * saved as attachments, like a picture put in a note, and the card points at them. A card
 * Anki has already reviewed is due when Anki had it due, and goes on from the gap it had there.
 */

export interface AnkiImport {
  cards: Flashcard[]
  /** the deck most of the cards were in ("Greek gods") */
  title: string
  /** notes in the package (more than MAX_CARDS: the rest left out) */
  notes: number
  pictures: number
  /** pictures a card names that weren't in the package */
  missing: number
}

const ZSTD = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const unz = (b: Buffer) => (b.subarray(0, 4).equals(ZSTD) ? zlib.zstdDecompressSync(b) : b)

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif' }

/** The package's media: file name → its zip entry. */
function mediaFiles(entries: Map<string, ZipEntry>): Map<string, ZipEntry> {
  const out = new Map<string, ZipEntry>()
  const list = entries.get('media')?.data()
  if (!list?.length) return out
  // older packages: JSON {"0": "ares.jpg", …}
  try {
    for (const [k, name] of Object.entries(JSON.parse(list.toString('utf8')) as Record<string, string>)) {
      const e = entries.get(k)
      if (e && typeof name === 'string') out.set(name, e)
    }
    return out
  } catch {
    /* newer: protobuf */
  }
  // MediaEntries { repeated MediaEntry entries = 1 } · MediaEntry { string name = 1; uint32 size = 2; bytes sha1 = 3; uint32 legacy_zip_filename = 255 }
  const buf = unz(list)
  let i = 0
  for (const [field, value] of protoFields(buf)) {
    if (field !== 1 || !Buffer.isBuffer(value)) continue
    let name = ''
    let zipName: string | null = null
    for (const [f, v] of protoFields(value)) {
      if (f === 1 && Buffer.isBuffer(v)) name = v.toString('utf8')
      if (f === 255 && typeof v === 'number') zipName = String(v)
    }
    const e = entries.get(zipName ?? String(i))
    if (name && e) out.set(name, e)
    i++
  }
  return out
}

/** The fields of a protobuf message: [number, varint | bytes]. */
function* protoFields(b: Buffer): Generator<[number, number | Buffer]> {
  let p = 0
  const varint = () => {
    let n = 0
    let mul = 1
    for (;;) {
      if (p >= b.length) throw new Error('bad media list')
      const x = b[p++]
      n += (x & 0x7f) * mul
      if (!(x & 0x80)) return n
      mul *= 128
    }
  }
  while (p < b.length) {
    const tag = varint()
    const field = Math.floor(tag / 8)
    const type = tag & 7
    if (type === 0) yield [field, varint()]
    else if (type === 2) {
      const len = varint()
      yield [field, b.subarray(p, p + len)]
      p += len
    } else if (type === 1) p += 8
    else if (type === 5) p += 4
    else return
  }
}

/**
 * What Anki remembers of a card: its own FSRS numbers when that's on (in `data`, as JSON). Otherwise its interval is
 * how long it lasts, and its ease (2500 to start with, at least 1300) how hard it is.
 */
function memoryFrom(row: AnkiRow, due: number | undefined): CardMemory | undefined {
  let own: { s?: unknown; d?: unknown; lrt?: unknown } = {}
  try {
    own = (JSON.parse(row.data || '{}') ?? {}) as typeof own
  } catch {
    /* an add-on's own text */
  }
  const now = Date.now()
  const at = Math.min(now, typeof own.lrt === 'number' && own.lrt > 0 ? own.lrt * 1000 : (due ?? now) - row.ivl * 86_400_000)
  const ease = Math.min(10, Math.max(1, 5 + (2500 - (row.factor || 2500)) / 240))
  return cardMemory({ s: own.s, d: own.d, at }) ?? cardMemory({ s: row.ivl, d: ease, at })
}

interface AnkiRow {
  nid: number
  did: number
  type: number
  /** days since the collection began */
  due: number
  /** days */
  ivl: number
  factor?: number
  data?: string
}

export function readAnkiPackage(store: Store, data: Buffer): AnkiImport {
  let entries: Map<string, ZipEntry>
  try {
    entries = new Map(readZip(data).map((e) => [e.name, e]))
  } catch {
    throw new Error('That isn’t an Anki package (.apkg).')
  }
  const col = entries.get('collection.anki21b') ?? entries.get('collection.anki21') ?? entries.get('collection.anki2')
  if (!col) throw new Error('No Anki collection in that file.')
  const db = new Database(unz(col.data()), { readonly: true })
  try {
    const crt = Number((db.prepare('SELECT crt FROM col').get() as { crt?: number } | undefined)?.crt ?? 0)
    const notes = db.prepare('SELECT id, flds FROM notes ORDER BY id').all() as { id: number; flds: string }[]
    // the first card of each note (its progress), and the deck it's in
    const cardRows = db.prepare('SELECT * FROM cards ORDER BY nid, ord').all() as AnkiRow[]
    const firstCard = new Map<number, AnkiRow>()
    for (const c of cardRows) if (!firstCard.has(c.nid)) firstCard.set(c.nid, c)
    const media = mediaFiles(entries)
    const saved = new Map<string, string | null>()
    const byHash = new Map<string, string>()
    let pictures = 0
    let missing = 0
    const picture = (name: string): string | null => {
      if (saved.has(name)) return saved.get(name)!
      const e = media.get(name)
      const mime = MIME[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '']
      let id: string | null = null
      if (e && mime) {
        const bytes = unz(e.data())
        const hash = crypto.createHash('sha256').update(bytes).digest('hex')
        id = byHash.get(hash) ?? null
        if (!id && bytes.length) {
          id = newId()
          store.putAttachment({ id, mime, name, size: bytes.length, created_at: Date.now() }, bytes, 'skipped')
          byHash.set(hash, id)
          pictures++
        }
      } else missing++
      saved.set(name, id)
      return id
    }
    const decks = new Map<number, number>()
    const cards: Flashcard[] = []
    for (const n of notes) {
      if (cards.length >= MAX_CARDS) break
      const c = cardFromAnki(n.flds.split('\x1f'))
      if (!c) continue
      const card: Flashcard = { id: newId(), front: c.front, back: c.back }
      const f = c.frontPics.map(picture).filter((x): x is string => !!x)
      const b = c.backPics.map(picture).filter((x): x is string => !!x)
      if (f.length) card.frontImgs = f
      if (b.length) card.backImgs = b
      const row = firstCard.get(n.id)
      if (row) {
        decks.set(row.did, (decks.get(row.did) ?? 0) + 1)
        // a review card (type 2): its interval and when it's due (days since the collection began)
        if (row.type === 2 && row.ivl > 0) {
          card.box = boxFor(row.ivl)
          if (crt > 0 && row.due > 0) card.due = (crt + row.due * 86_400) * 1000
          const mem = memoryFrom(row, card.due)
          if (mem) card.mem = mem
        }
      }
      if (card.front || card.back || card.frontImgs || card.backImgs) cards.push(card)
    }
    return { cards, title: deckName(db, decks), notes: notes.length, pictures, missing }
  } finally {
    db.close()
  }
}

/** The name of the deck most cards are in (its last part: "Myths::Greek gods" → "Greek gods"). */
function deckName(db: Database.Database, counts: Map<number, number>): string {
  const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (top === undefined) return ''
  let name = ''
  try {
    name = (db.prepare('SELECT name FROM decks WHERE id = ?').get(top) as { name?: string } | undefined)?.name ?? ''
  } catch {
    // older collections: the decks are JSON in col
    try {
      const all = JSON.parse((db.prepare('SELECT decks FROM col').get() as { decks: string }).decks) as Record<string, { name?: string }>
      name = all[String(top)]?.name ?? ''
    } catch {
      /* no name */
    }
  }
  const last = name.split(/\x1f|::/).pop()?.trim() ?? ''
  return last === 'Default' ? '' : last.slice(0, 120)
}
