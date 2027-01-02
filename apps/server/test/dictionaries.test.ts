import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { Dictionaries, DictionaryError } from '../src/dictionaries'

function files(size = 11, oversized?: 'index' | 'text') {
  const info = Buffer.from("StarDict's dict ifo file\nversion=2.4.2\nbookname=Test\nwordcount=1\nsametypesequence=h\n")
  const record = Buffer.alloc(8)
  record.writeUInt32BE(size, 4)
  const large = gzipSync(Buffer.alloc(1024 * 1024))
  const index = oversized === 'index' ? Buffer.concat(Array(33).fill(large)) : gzipSync(Buffer.concat([Buffer.from('Café\0'), record]))
  const header = Buffer.alloc(8)
  header.writeUInt32BE(info.length)
  header.writeUInt32BE(index.length, 4)
  return Buffer.concat([header, info, index, oversized === 'text' ? Buffer.concat(Array(129).fill(large)) : gzipSync('<b>shop</b>')])
}

it('publishes only complete dictionaries and looks up normalized words after restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'stardict-'))
  try {
    const dictionaries = new Dictionaries(root)
    await expect(dictionaries.install(files(12))).rejects.toThrow(DictionaryError)
    expect(dictionaries.list()).toEqual([])
    await dictionaries.install(files())
    expect(new Dictionaries(root).lookup('CAFE\u0301')).toEqual([{ name: 'Test', meanings: ['shop'] }])
    expect(dictionaries.lookup('other')).toEqual([])
    dictionaries.remove(dictionaries.list()[0].id)
    expect(dictionaries.list()).toEqual([])
  } finally {
    rmSync(root, { recursive: true })
  }
})


it.each(['index', 'text'] as const)('limits the expanded %s before importing', async part => {
  const root = mkdtempSync(join(tmpdir(), 'stardict-'))
  try {
    const dictionaries = new Dictionaries(root)
    await expect(dictionaries.install(files(11, part))).rejects.toThrow(/too large when unpacked/)
    expect(dictionaries.list()).toEqual([])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
