import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, makeZip } from './zip'
import { bookmarklet, detectBrowser } from './clipper'

describe('makeZip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('writes a zip that unzip reads back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zip-'))
    const file = join(dir, 'a.zip')
    writeFileSync(file, makeZip([
      { name: 'manifest.json', data: '{"a":1}' },
      { name: 'icons/icon.png', data: new Uint8Array([0, 1, 2, 255]) },
    ]))
    // Python's zipfile checks every entry's CRC, then unpacks
    execFileSync('python3', ['-I', '-c', 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; z.extractall(sys.argv[2])', file, join(dir, 'out')])
    expect(readFileSync(join(dir, 'out', 'manifest.json'), 'utf8')).toBe('{"a":1}')
    expect([...readFileSync(join(dir, 'out', 'icons', 'icon.png'))]).toEqual([0, 1, 2, 255])
  })
})

describe('clipper', () => {
  it('tells the browsers apart', () => {
    expect(detectBrowser('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0', 0)).toBe('edge')
    expect(detectBrowser('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', 0)).toBe('chrome')
    expect(detectBrowser('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 0)).toBe('firefox')
    expect(detectBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 0)).toBe('safari')
    expect(detectBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 5)).toBe('ios')
  })

  it('makes a bookmark that opens the import at this page', () => {
    const code = bookmarklet('https://notes.example.com/')
    expect(code).toMatch(/^javascript:/)
    expect(code).toContain('"https://notes.example.com/#clip="+encodeURIComponent(location.href)')
  })
})
