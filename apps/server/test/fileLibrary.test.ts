import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, type App } from '../src/app'
import { loadConfig } from '../src/config'
import { FileLibrary, pathWords, workIn, yearIn } from '../src/fileLibrary'

/** Stand-ins for the programs that read, so this runs the same everywhere: a "PDF" here is text, pages split by lines of ---. */
const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-library-bin-'))
const program = (name: string, js: string) => fs.writeFileSync(path.join(bin, name), `#!${process.execPath}\nconst fs = require('fs'); const a = process.argv.slice(2)\n${js}\n`, { mode: 0o755 })
program('pdftotext', `if (a[0] === '-v') process.exit(0); const t = fs.readFileSync(a.at(-2), 'utf8'); if (t === 'broken') process.exit(1); process.stdout.write(t.split('\\n---\\n').map((p) => (p.startsWith('SCAN') ? '' : p) + '\\f').join(''))`)
program('pdftoppm', `const n = Number(a[a.indexOf('-f') + 1]); if (fs.readFileSync(a.at(-2), 'utf8').split('\\n---\\n')[n - 1].includes('CRASH')) process.exit(1); fs.writeFileSync(a.at(-1) + '.pgm', fs.readFileSync(a.at(-2), 'utf8').split('\\n---\\n')[n - 1])`)
program('tesseract', `if (a[0] === '--version') process.exit(0); process.stdout.write(fs.readFileSync(a[0], 'utf8').replace('SCAN', '') + '\\f')`)
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`
delete process.env.NODARO_TESSERACT

const TOKEN = 'test-token-0123456789abcdef'
const words = (s: string) => `${s} and enough other words on the sheet to be a page of text`
let dir: string
let root: string
let lib: FileLibrary | null
let app: App | null
const saved = new Map<string, unknown>()
const settings = { getSetting: <T,>(k: string) => (saved.get(k) as T) ?? null, setSetting: (k: string, v: unknown) => void saved.set(k, v) }
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
}
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 25))
  expect(ok()).toBe(true)
}
const settled = () => until(() => !lib!.view().scanning && !lib!.view().waiting)
const search = async (q: Parameters<FileLibrary['search']>[0]) => (await lib!.search(q)).hits
const names = async (q: Parameters<FileLibrary['search']>[0]) => (await search(q)).map((h) => h.name)

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-library-test-'))
  root = path.join(dir, 'asbuilts')
  saved.clear()
  lib = app = null
  put('Water/1998/ElmSt_WTR.pdf', `${words('Cover sheet')}\n---\nSCAN 8 INCH DUCTILE IRON at hydrant 14`)
  put('Storm Sewer/2004/SS-1042.pdf', words('Manhole rim elevation 812.40'))
  put('City Hall/plans.dwg', 'AC1027')
  put('.DS_Store', 'x')
})
afterEach(async () => {
  await lib?.stop()
  await app?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
const start = () => {
  lib = new FileLibrary(path.join(dir, 'data'), [root], settings)
  lib.start()
  return settled()
}

describe('what a path says', () => {
  it('splits names into words', () => expect(pathWords('Water/ElmSt_1998-WTR12.pdf')).toBe('Water Elm St 1998 WTR 12 pdf'))
  it('finds the kinds of work', () => {
    expect(workIn('Storm Sewer/x.pdf')).toEqual(['storm'])
    expect(workIn('Waste Water/x.pdf')).toEqual(['sanitary'])
    expect(workIn('Water and Sanitary Sewer/x.pdf')).toEqual(['water', 'sanitary'])
    expect(workIn('Elm Street/x.pdf')).toEqual([])
  })
  it('finds the year, the nearest folder first', () => {
    expect(yearIn('1990-1999/1998/Elm 2012.pdf')).toBe(1998)
    expect(yearIn('Water/Elm 1987.pdf')).toBe(1987)
    expect(yearIn('Water/120456.pdf')).toBe(null)
    expect(yearIn('Water/2999.pdf')).toBe(null)
  })
})

describe('the file library', () => {
  it('finds files by name, and words on their pages, scans too', async () => {
    await start()
    expect(lib!.view()).toMatchObject({ on: true, files: 3, read: 2, failed: 0, folders: [{ name: 'City Hall' }, { name: 'Storm Sewer' }, { name: 'Water' }], years: [{ year: 2004 }, { year: 1998 }] })
    const [hit] = (await search({ q: 'ductile iron' }))
    expect(hit).toMatchObject({ name: 'ElmSt_WTR.pdf', folder: 'Water/1998', page: 2, pages: 2, year: 1998, work: ['Water'] })
    expect(hit.snippet).toContain('[[DUCTILE]]')
    // (a word of its name with one on the page)
    expect((await search({ q: 'elm hydrant' }))[0].page).toBe(2)
    expect((await search({ q: 'elm' }))).toMatchObject([{ page: null, snippet: '' }])
    expect(await names({ q: 'plans' })).toEqual(['plans.dwg'])
    expect(await names({})).toEqual(['plans.dwg', 'SS-1042.pdf', 'ElmSt_WTR.pdf'])
    expect(await names({ work: 'storm' })).toEqual(['SS-1042.pdf'])
    expect(await names({ q: 'sheet', year: 2004 })).toEqual(['SS-1042.pdf'])
    expect(await names({ q: 'sheet', folder: 'Water' })).toEqual(['ElmSt_WTR.pdf'])
    expect(await names({ q: '"-*' })).toEqual([])
  })

  it('follows changes and deletions, but not a folder that went away', async () => {
    await start()
    put('Water/1998/ElmSt_WTR.pdf', words('Replaced by a PVC main'))
    fs.rmSync(path.join(root, 'City Hall'), { recursive: true })
    await lib!.scan()
    await settled()
    expect(await names({ q: 'ductile' })).toEqual([])
    expect(await names({ q: 'pvc' })).toEqual(['ElmSt_WTR.pdf'])
    expect(lib!.view().files).toBe(2)
    fs.renameSync(root, `${root}-off`)
    fs.mkdirSync(root)
    await lib!.scan()
    expect(lib!.view()).toMatchObject({ files: 2, away: ['asbuilts'] })
    expect(await names({ q: 'pvc' })).toEqual(['ElmSt_WTR.pdf'])
  })

  it('says which files couldn’t be read, and tries them again when asked', async () => {
    put('bad.pdf', 'broken')
    await start()
    expect(lib!.view().failed).toBe(1)
    await lib!.scan()
    await settled()
    expect(lib!.view().failed).toBe(1)
    const at = fs.statSync(path.join(root, 'bad.pdf')).mtime
    fs.writeFileSync(path.join(root, 'bad.pdf'), 'fixed!')
    fs.utimesSync(path.join(root, 'bad.pdf'), at, at)
    await lib!.scan(true)
    await settled()
    expect(lib!.view().failed).toBe(0)
  })

  it('keeps what was read when a folder is renamed, or the whole library has another path', async () => {
    await start()
    const { id } = (await search({ q: 'ductile' }))[0]
    fs.renameSync(path.join(root, 'Water'), path.join(root, 'Sanitary Sewer'))
    await lib!.scan()
    expect(lib!.view()).toMatchObject({ files: 3, read: 2, waiting: 0 })
    expect(await search({ q: 'ductile sanitary' })).toMatchObject([{ id, folder: 'Sanitary Sewer/1998', work: ['Water', 'Sanitary sewer'], page: 2 }])
    await lib!.stop()
    fs.renameSync(root, `${root}-2`)
    root = `${root}-2`
    saved.set('library.paused', true)
    lib = new FileLibrary(path.join(dir, 'data'), [root], settings)
    lib.start()
    await until(() => !lib!.view().scanning)
    expect(lib.view()).toMatchObject({ files: 3, read: 2, waiting: 0 })
    expect(await names({ q: 'ductile' })).toEqual(['ElmSt_WTR.pdf'])
  })

  it('reads the other pages when one can’t be', async () => {
    put('set.pdf', `${words('One')}\n---\nSCAN CRASH\n---\nSCAN culvert at station nine`)
    await start()
    expect(lib!.view().failed).toBe(1)
    expect(await search({ q: 'culvert' })).toMatchObject([{ name: 'set.pdf', page: 3 }])
  })

  it('gives Tesseract only real pictures, and follows no link put in a file’s place', async () => {
    // (a text with a path in it, Tesseract takes for a list of pictures to read)
    put('plan.png', `${path.join(dir, 'secret.png')}\n`)
    put('real.png', '\u0089PNG')
    fs.writeFileSync(path.join(root, 'real.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('lettering on a picture')]))
    put('notes.txt', 'harmless')
    fs.writeFileSync(path.join(dir, 'secret.txt'), 'topsecret')
    saved.set('library.paused', true)
    lib = new FileLibrary(path.join(dir, 'data'), [root], settings)
    lib.start()
    await until(() => !lib!.view().scanning && lib!.view().files === 6)
    fs.rmSync(path.join(root, 'notes.txt'))
    fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(root, 'notes.txt'))
    lib.setPaused(false)
    await settled()
    expect(lib.view().failed).toBe(2)
    expect(await names({ q: 'lettering' })).toEqual(['real.png'])
    expect(await names({ q: 'topsecret' })).toEqual([])
    expect(await names({ q: 'secret' })).toEqual([])
  })

  it('pauses, and goes on', async () => {
    saved.set('library.paused', true)
    lib = new FileLibrary(path.join(dir, 'data'), [root], settings)
    lib.start()
    await until(() => !lib!.view().scanning && lib!.view().files === 3)
    expect(lib.view()).toMatchObject({ paused: true, waiting: 2, read: 0 })
    expect((await search({ q: 'elm' }))[0].unread).toBe(true)
    lib.setPaused(false)
    await settled()
    expect(lib.view().read).toBe(2)
  })

  it('opens only files of the library, and never through a link', async () => {
    fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret')
    fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(root, 'link.txt'))
    await start()
    expect(await names({ q: 'link' })).toEqual([])
    const [hit] = (await search({ q: 'plans' }))
    const { handle, size } = await lib!.open(hit.id)
    expect([size, (await handle.readFile()).toString()]).toEqual([6, 'AC1027'])
    await handle.close()
    // its folder became a link to another place
    fs.renameSync(path.join(root, 'City Hall'), path.join(dir, 'elsewhere'))
    fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(root, 'City Hall'))
    await expect(lib!.open(hit.id)).rejects.toThrow('can’t be opened')
    await expect(lib!.open(9999)).rejects.toThrow('isn’t in the library')
  })

  it('serves it to your devices only', async () => {
    app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: path.join(dir, 'data'), NODARO_FILE_LIBRARY: root }))
    const port = await new Promise<number>((r) => app!.server.listen(0, '127.0.0.1', () => r((app!.server.address() as { port: number }).port)))
    const get = (p: string, token = TOKEN) => fetch(`http://127.0.0.1:${port}/api/library${p}`, { headers: { Authorization: `Bearer ${token}` } })
    expect((await get('', 'wrong')).status).toBe(401)
    let hits: { id: number }[] = []
    for (let i = 0; i < 200 && !hits.length; i++) {
      hits = ((await (await get('/search?q=ductile')).json()) as { hits: { id: number }[] }).hits
      await new Promise((r) => setTimeout(r, 25))
    }
    const file = await get(`/file/${hits[0].id}`)
    expect(file.headers.get('content-disposition')).toBe('attachment')
    expect(await file.text()).toContain('DUCTILE')
    expect((await get('/file/9999')).status).toBe(404)
  })

  it('is off without a folder', async () => {
    lib = new FileLibrary(path.join(dir, 'data'), [], settings)
    lib.start()
    expect(lib.view().on).toBe(false)
    await expect(lib!.search({})).rejects.toThrow('no file library')
  })
})
