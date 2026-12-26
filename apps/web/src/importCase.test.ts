import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * A Mac's disk doesn't tell upper from lower case, so there `./CanvasExport` finds canvasExport.ts
 * before CanvasExport.tsx and the iOS build fails, while Linux (and CI) builds fine. This looks
 * imports up both ways. When it fails: rename one of the files, or import it with its extension.
 */
const src = dirname(fileURLToPath(import.meta.url))
// (the order Vite tries them in)
const ENDINGS = ['', '.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json', '/index.ts', '/index.tsx']

describe('imports', () => {
  it('find the same file on a disk that ignores upper and lower case', () => {
    const files = readdirSync(src, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
    const exact = new Set(files)
    const anyCase = new Map(files.map((f) => [f.toLowerCase(), f]))
    const wrong: string[] = []
    let looked = 0
    for (const file of files.filter((f) => /\.tsx?$/.test(f))) {
      for (const [, name] of readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport|\bimport\()\s*['"](\.[^'"?]*)/g)) {
        const path = join(dirname(file), name)
        const linux = ENDINGS.map((e) => path + e).find((p) => exact.has(p))
        const mac = ENDINGS.map((e) => anyCase.get((path + e).toLowerCase())).find(Boolean)
        looked++
        if (linux !== mac) wrong.push(`${relative(src, file)}: ${name} → ${mac && relative(src, mac)}`)
      }
    }
    expect(looked).toBeGreaterThan(100)
    expect(wrong).toEqual([])
  })
})
