import Database from 'better-sqlite3'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'

const unpack = promisify(gunzip)
const MB = 1024 ** 2
export class DictionaryError extends Error {}
const invalid = () => new DictionaryError('Check that the three StarDict files belong together and contain text.')
async function expand(data: Buffer, limit: number) {
  if (data.length > limit) throw invalid()
  if (data[0] !== 31 || data[1] !== 139) return data
  try {
    return await unpack(data, { maxOutputLength: limit })
  } catch {
    throw new DictionaryError('Damaged dictionary or too large when unpacked (32 MB index, 128 MB text).')
  }
}

const key = (word: string) => word.trim().normalize().toLowerCase()

// StarDict omits the last field's terminator when the types are in the .ifo.
// Skip binary fields and return plain text only, including for HTML and XDXF.
function definition(entry: Buffer, types: string) {
  const parts: string[] = []
  let pos = 0
  for (let i = 0; pos < entry.length; i++) {
    const type = types ? types[i] : String.fromCharCode(entry[pos++])
    if (!type || !/^[A-Za-z]$/.test(type) || i > 256) throw invalid()
    const last = i === types.length - 1
    if (type <= 'Z') {
      if (last) break
      if (pos + 4 > entry.length) throw invalid()
      pos += 4 + entry.readUInt32BE(pos)
      if (pos > entry.length) throw invalid()
      continue
    }
    const end = last ? entry.length : entry.indexOf(0, pos)
    if (end < 0) throw invalid()
    let value = entry.toString('utf8', pos, end)
    if ('hgxk'.includes(type)) value = value.replace(/<[^<>]*>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
    parts.push(value.trim())
    pos = end + 1
  }
  return parts.join('\n').trim()
}

export class Dictionaries {
  private dir: string
  constructor(root: string) {
    this.dir = join(root, 'dictionaries')
  }
  private file(id: string) {
    if (!/^[a-f0-9]{24}$/.test(id)) throw invalid()
    return join(this.dir, id + '.db')
  }
  private read(id: string, sql: string, ...args: string[]) {
    const db = new Database(this.file(id), { readonly: true })
    try {
      return db.prepare(sql).pluck().all(...args) as string[]
    } finally {
      db.close()
    }
  }
  list() {
    if (!existsSync(this.dir)) return []
    return readdirSync(this.dir).filter(f => /^[a-f0-9]{24}\.db$/.test(f)).map(f => {
      const id = f.slice(0, -3)
      return { id, name: this.read(id, 'SELECT name FROM info')[0] }
    })
  }
  remove(id: string) {
    if (existsSync(this.file(id))) unlinkSync(this.file(id))
  }
  lookup(word: string) {
    return this.list().map(({ id, name }) => ({
      name, meanings: this.read(id, 'SELECT meaning FROM words WHERE word = ? LIMIT 5', key(word)),
    })).filter(row => row.meanings.length)
  }
  // Two big-endian lengths followed by .ifo, .idx[.gz], .dict[.dz].
  async install(body: Buffer) {
    if (body.length < 8) throw invalid()
    const a = 8 + body.readUInt32BE(0)
    const b = a + body.readUInt32BE(4)
    if (a > 65536 || b >= body.length) throw invalid()
    const info = body.toString('utf8', 8, a)
    const name = /^bookname=(.+)$/m.exec(info)?.[1].trim().slice(0, 160)
    const types = /^sametypesequence=(.*)$/m.exec(info)?.[1].trim() ?? ''
    const count = Number(/^wordcount=(\d+)$/m.exec(info)?.[1])
    const wide = /^idxoffsetbits=64$/m.test(info)
    if (!name || !(count > 0 && count <= 1000000)) throw invalid()
    const index = await expand(body.subarray(a, b), 32 * MB)
    const data = await expand(body.subarray(b), 128 * MB)
    mkdirSync(this.dir, { recursive: true })
    const file = this.file(randomBytes(12).toString('hex'))
    const temp = file + '.tmp'
    const db = new Database(temp)
    try {
      db.exec('BEGIN; CREATE TABLE info(name TEXT); CREATE TABLE words(word TEXT, meaning TEXT); CREATE INDEX lookup ON words(word)')
      db.prepare('INSERT INTO info VALUES (?)').run(name)
      const insert = db.prepare('INSERT INTO words VALUES (?, ?)')
      let pos = 0, total = 0, saved = 0
      for (let i = 0; i < count; i++) {
        const end = index.indexOf(0, pos)
        if (end <= pos || end - pos > 1024 || end + (wide ? 13 : 9) > index.length) throw invalid()
        const word = key(index.toString('utf8', pos, end))
        const offset = wide ? Number(index.readBigUInt64BE(end + 1)) : index.readUInt32BE(end + 1)
        pos = end + (wide ? 13 : 9)
        const size = index.readUInt32BE(pos - 4)
        total += size
        if (size > MB || offset + size > data.length || total > 256 * MB) throw invalid()
        const meaning = definition(data.subarray(offset, offset + size), types)
        if (meaning) {
          insert.run(word, meaning.length > 16000 ? meaning.slice(0, 16000) + '… [shortened]' : meaning)
          saved++
        }
        if (i % 1000 === 0) await setImmediate()
      }
      if (!saved || pos !== index.length) throw invalid()
      db.exec('COMMIT')
      db.close()
      renameSync(temp, file)
    } finally {
      if (db.open) db.close()
      if (existsSync(temp)) unlinkSync(temp)
    }
  }
}
