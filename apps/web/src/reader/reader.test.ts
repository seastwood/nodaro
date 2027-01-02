import { Blob } from 'node:buffer' // (jsdom's has no arrayBuffer)
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { cleanChapter, scalableSizes } from './safeBook'
import { isProtected, mobiProtected, plain } from './openBook'
import { asBookFile, bookLabel, isBookFile } from '../lib/bookFile'
import { bookKey, bookmarksOf, drawingOf, highlightsOf, listBookmarks, listHighlights, pageInk, passageInk, readPlaces, removeHighlight, savePlace, type Highlight } from '../lib/books'
import { DRAWING_WIDTH, SealedNote, getDrawingMeta, getStrokes, hasPlainContent, newFolderKey, unsealNote, type Stroke } from '@nodaro/core'
import { DRAW_ORIGIN } from '../editor/undo'
import { createUndoManager } from '../editor/undoManager'
import { drawMark, inBookOrder, passageText, quoteBlocks, quoteHtml, sharedText } from './highlights'
import { convertPlaces, deviceLabel, readingMap } from '../lib/readingPlaces'
import { sha1 } from './sha1'
import { sync } from '../lib/sync'
import { onPage } from './BookReader'

const place = vi.hoisted(() => ({ mode: { kind: 'plain' } as { kind: string; folder?: string; unlocked?: boolean }, keys: {} as Record<string, CryptoKey> }))
vi.mock('../lib/folderKeys', () => ({ folderKey: (id: string | null) => (id ? (place.keys[id] ?? null) : null) }))
// no server and no storage here: just the document the places are kept in
vi.mock('../lib/sync', async () => {
  const { Doc } = await import('yjs')
  return { sync: { workspace: { doc: new Doc(), stored: new Doc() }, modeFor: () => place.mode } }
})
vi.mock('../lib/attachments', () => ({ addAttachment: vi.fn(), addSealedAttachment: vi.fn(), attachmentBlob: vi.fn(), attachmentUrl: vi.fn(), keptBlob: vi.fn() }))
vi.mock('../lib/workspace', () => ({ workspaceDoc: {}, getWorkspace: () => ({ lockedNoteIds: new Set() }) }))
vi.mock('../lib/itemJump', () => ({ addToOpenNote: vi.fn(), noteBeside: () => null }))
vi.mock('../editor/blockClipboard', () => ({ writeTextClipboard: vi.fn() }))
vi.mock('../lib/commands', () => ({ registerCommands: () => () => undefined }))
vi.mock('../lib/features', () => ({ useFeature: () => true }))

const page = (body: string, head = '') => `<html xmlns="http://www.w3.org/1999/xhtml"><head>${head}</head><body>${body}</body></html>`
const parse = (r: { text: string; type: string }) => new DOMParser().parseFromString(r.text, r.type.split(';')[0] as DOMParserSupportedType)

describe('a chapter made safe', () => {
  it('loses its scripts and handlers, and gets a policy first', () => {
    const r = cleanChapter(page('<p onclick="steal()">Hi</p><script src="x.js">steal()</script><a href=" java&#10;script:steal()">x</a><iframe srcdoc="y" src="https://x.test"/>', '<title>t</title>'), 'application/xhtml+xml')
    expect(r.text).not.toMatch(/steal|x\.js|x\.test|srcdoc/)
    const d = parse(r)
    expect(d.head.firstElementChild?.getAttribute('http-equiv')).toBe('Content-Security-Policy')
    expect(d.head.firstElementChild?.getAttribute('content')).toMatch(/^default-src 'none'/)
  })
  it('keeps every element, so places in the book stay right', () => {
    const d = parse(cleanChapter(page('<p>a</p><script>1</script><object data="z"/><p id="b">b</p>'), 'application/xhtml+xml'))
    expect([...d.body.children].map((e) => e.localName)).toEqual(['p', 'script', 'object', 'p'])
  })
  it('works for plain HTML, broken XHTML, no head, and an SVG page', () => {
    for (const [text, type] of [
      ['<p>a<script>steal()</script>', 'text/html'],
      ['<html><body><p>a<br></p><script>steal()</script></body>', 'application/xhtml+xml'],
      ['<html xmlns="http://www.w3.org/1999/xhtml"><body onload="steal()"><p>a</p></body></html>', 'application/xhtml+xml'],
      ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 40" onload="steal()"><script>steal()</script></svg>', 'image/svg+xml'],
    ]) {
      const r = cleanChapter(text, type)
      expect(r.text).not.toContain('steal')
      expect(r.text).toContain('Content-Security-Policy')
    }
  })
  it('can’t get round the policy: a style sheet instruction, a false head, another root, an animated link', () => {
    const X = 'xmlns="http://www.w3.org/1999/xhtml"'
    for (const text of [
      `<?xml-stylesheet href="blob:x" type="text/xsl"?><html ${X}><head/><body><p>a</p><?xml-stylesheet href="y"?></body></html>`,
      `<html ${X}><head xmlns="urn:x"/><body><p>a</p></body></html>`,
      `<div ${X}><p>a</p></div>`,
      `<html ${X}><head/><body><p>a</p><svg xmlns="http://www.w3.org/2000/svg"><a><animate attributeName="href" values="javascript:steal()"/></a></svg></body></html>`,
    ]) {
      const r = cleanChapter(text, 'application/xhtml+xml')
      expect(r.text).toMatch(/^<html xmlns="http:\/\/www.w3.org\/1999\/xhtml"/)
      expect(r.text).not.toMatch(/xml-stylesheet|steal|attributeName/)
      const d = parse(r)
      expect([...d.documentElement.children].map((e) => `${e.namespaceURI}:${e.localName}`)).toEqual(['http://www.w3.org/1999/xhtml:head', 'http://www.w3.org/1999/xhtml:body'])
      expect(d.head.firstElementChild?.getAttribute('http-equiv')).toBe('Content-Security-Policy')
      expect(d.body.textContent).toContain('a')
    }
  })
  it('text sizes in px and pt follow the reader’s', () => {
    expect(scalableSizes('p{font-size:8px;margin:8px} b{font-size: 12pt}')).toBe('p{font-size:0.5rem;margin:8px} b{font-size: 1rem}')
  })
  it('and so do sizes with a name, and those in the font shorthand', () => {
    expect(scalableSizes('p{font-size: medium} b{FONT-SIZE:x-large!important} i{font-size:\tsmall;}')).toBe('p{font-size: 1rem} b{FONT-SIZE:1.5rem!important} i{font-size:\t0.8125rem;}')
    expect(scalableSizes('p{font:italic small-caps bold 12px/18px "Large Print", serif}')).toBe('p{font:italic small-caps bold 0.75rem/18px "Large Print", serif}')
    const same = 'p{font-size:1.2em;font-family:Small Fonts;font-variant:small-caps} .font-size-small{color:red} b{font-size:smaller;font-size:larger}'
    expect(scalableSizes(same)).toBe(same)
    const t = performance.now()
    for (const hang of ['font: ', 'font-size:', '1', 'font:1']) scalableSizes(hang.repeat(40_000))
    expect(performance.now() - t).toBeLessThan(1500)
  })
})

describe('book files', () => {
  it('are told by name or type', () => {
    expect(['a.EPUB', 'a.azw3', 'a.mobi', 'a.fb2.zip', 'a.cbz'].every((n) => isBookFile(n))).toBe(true)
    expect(isBookFile('a.zip') || isBookFile('a.pdf') || isBookFile('epub')).toBe(false)
    expect(bookLabel('x', 'application/epub+zip')).toBe('EPUB')
    expect(asBookFile(new File(['x'], 'a.fb2', { type: 'text/xml' })).type).toBe('application/x-fictionbook+xml')
  })
  it('copy protection is told apart from scrambled fonts', async () => {
    const enc = (a: string) => `<encryption xmlns:e="http://www.w3.org/2001/04/xmlenc#"><e:EncryptedData><e:EncryptionMethod Algorithm="${a}"/></e:EncryptedData></encryption>`
    expect(isProtected(null)).toBe(false)
    expect(isProtected(enc('http://www.idpf.org/2008/embedding'))).toBe(false)
    expect(isProtected(enc('http://www.w3.org/2001/04/xmlenc#aes128-cbc'))).toBe(true)
    const mobi = (e: number) => {
      const b = new Uint8Array(120)
      b.set(new TextEncoder().encode('BOOKMOBI'), 60)
      new DataView(b.buffer).setUint32(78, 90)
      new DataView(b.buffer).setUint16(102, e)
      return new Blob([b]) as unknown as globalThis.Blob
    }
    expect(await mobiProtected(mobi(0))).toBe(false)
    expect(await mobiProtected(mobi(2))).toBe(true)
  })
  it('SHA-1 without crypto.subtle', () => {
    const hex = (s: string) => [...sha1(s)].map((b) => b.toString(16).padStart(2, '0')).join('')
    expect(hex('abc')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d')
    expect(hex('a'.repeat(200))).toBe('e61cfffe0d9195a525fc6cf06ca2d77119c24a40')
  })
  it('details in any shape', () => {
    expect(plain([{ name: { en: 'A B' } }, 'C'])).toBe('A B, C')
  })
})

describe('where you are', () => {
  const file = (s: string) => new Blob([s]) as unknown as globalThis.Blob
  beforeEach(() => localStorage.clear())
  it('is kept per device, the latest first, and doesn’t touch the note', async () => {
    const key = await bookKey(file('a book'))
    expect(key).toBe(await bookKey(file('a book')))
    expect(key).not.toBe(await bookKey(file('b book')))
    await savePlace('note12345', key, { cfi: 'epubcfi(/6/2)', fraction: 0.1 })
    localStorage.clear() // another device
    await savePlace('note12345', key, { cfi: 'epubcfi(/6/8)', fraction: 0.5 })
    const map = sync.workspace.doc.getMap<{ at: number }>('reading')
    expect(map.size).toBe(2)
    const places = await readPlaces('note12345', key)
    expect(places.map((p) => p.mine).sort()).toEqual([false, true])
    expect(places[0].at).toBeGreaterThanOrEqual(places[1].at)
  })
  it('of a book in an encrypted note is sealed, and says nothing about the book', async () => {
    const key = await bookKey(file('secret book'))
    const ws = sync.workspace.doc
    const map = readingMap(ws)
    map.clear()
    const fractions = async () => (await readPlaces('note12345', key)).map((p) => p.fraction)
    await savePlace('note12345', key, { cfi: 'epubcfi(/6/2)', fraction: 0.3, statsFile: 'plain-file' })
    const newKey = async () => (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])) as CryptoKey
    // the note is encrypted: its place goes with it, at once
    place.mode = { kind: 'sealed', folder: 'f1', unlocked: true }
    place.keys = { f1: await newKey(), f2: await newKey() }
    await convertPlaces(ws, 'note12345', 'f1')
    expect(JSON.stringify([...map.entries()].map(([k, v]) => [k, Object.keys(v)]))).not.toContain(key)
    expect([...map.values()].every((v) => 'k' in v && v.k === 'f1' && !('places' in v))).toBe(true)
    expect(await fractions()).toEqual([0.3])
    await savePlace('note12345', key, { cfi: 'epubcfi(/6/4)', fraction: 0.4, statsFile: 'sealed-file' })
    await savePlace('note12345', 'another-book', { cfi: 'epubcfi(/6/4)', fraction: 0.9 })
    // moved to another encrypted folder, then out: every book's place comes along
    await convertPlaces(ws, 'note12345', 'f2')
    place.keys = { f2: place.keys.f2 }
    expect(await fractions()).toEqual([0.4])
    expect((await readPlaces('note12345', key))[0].statsFiles).toEqual(['plain-file', 'sealed-file'])
    await convertPlaces(ws, 'note12345', null)
    place.keys = {}
    expect(await fractions()).toEqual([0.4])
    expect((await readPlaces('note12345', 'another-book'))[0].fraction).toBe(0.9)
    place.mode = { kind: 'plain' }
  })
  it('bookmarks are per book, in the order of the book', () => {
    const doc = new Y.Doc()
    const b = { cfi: '', label: '', text: '', at: 1 }
    bookmarksOf(doc).set('one', { ...b, book: 'k', fraction: 0.8 })
    bookmarksOf(doc).set('two', { ...b, book: 'k', fraction: 0.2 })
    bookmarksOf(doc).set('three', { ...b, book: 'other', fraction: 0.1 })
    expect(listBookmarks(doc, 'k').map((m) => m.id)).toEqual(['two', 'one'])
  })
  it('a bookmark is on the page it was made on, not the next', () => {
    const at = 'epubcfi(/6/4!/4,/2/1:0,/6/1:20)'
    expect(onPage('epubcfi(/6/4!/4/2/1:0)', at)).toBe(true)
    expect(onPage('epubcfi(/6/4!/4/4/1:3)', at)).toBe(true)
    expect(onPage('epubcfi(/6/4!/4/6/1:20)', at)).toBe(false)
    expect(onPage('epubcfi(/6/6!/4/2/1:0)', at)).toBe(false)
  })
  it('names the device', () => {
    expect(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 5)).toBe('iPad')
    expect(deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 0)).toBe('Mac')
  })
})

describe('highlights', () => {
  const h = (cfi: string, more: Partial<Highlight> = {}) => ({ book: 'k', cfi, fraction: 0, label: '', text: '', color: 'yellow' as const, note: '', at: 1, ...more })
  it('are per book, and listed in the order of the book', () => {
    const doc = new Y.Doc()
    highlightsOf(doc).set('late', h('epubcfi(/6/8!/4/2,/1:0,/1:5)', { at: 1 }))
    highlightsOf(doc).set('early', h('epubcfi(/6/4!/4/10,/1:3,/1:9)', { at: 2 }))
    highlightsOf(doc).set('first', h('epubcfi(/6/4!/4/2,/1:3,/1:9)', { at: 3 }))
    highlightsOf(doc).set('other', h('epubcfi(/6/2!/4/2,/1:3,/1:9)', { book: 'x' }))
    expect(inBookOrder(listHighlights(doc, 'k')).map((x) => x.id)).toEqual(['first', 'early', 'late'])
  })
  it('keep a line per paragraph, without how words are said', () => {
    document.body.innerHTML = '<p id="a">One <em>two</em>\n three</p><p>four <ruby>five<rt>5</rt></ruby><br>six</p><p id="z">seven eight</p>'
    const r = document.createRange()
    r.setStart(document.querySelector('#a')!.firstChild!, 1)
    r.setEnd(document.querySelector('#z')!.firstChild!, 5)
    expect(passageText(r)).toBe('ne two three\nfour five\nsix\nseven')
    r.setStart(document.querySelector('#z')!.firstChild!, 6)
    r.setEnd(document.querySelector('#z')!.firstChild!, 11)
    expect(passageText(r)).toBe('eight')
  })
  it('are drawn a rectangle per line, with a line under one with a note', () => {
    const rects = [new DOMRect(0, 0, 50, 10), new DOMRect(0, 12, 30, 10)]
    const look = { color: '#ff0', dark: false, text: '#000', note: false, outline: null }
    expect(drawMark(rects, look).querySelectorAll('rect')).toHaveLength(2)
    // (see-through, as one group, and not by blending, which Safari leaves out: the words stay readable)
    const ink = drawMark(rects, look).firstElementChild as SVGElement
    expect(Number(ink.getAttribute('opacity'))).toBeGreaterThan(0)
    expect(Number(ink.getAttribute('opacity'))).toBeLessThanOrEqual(0.3)
    expect(Number(drawMark(rects, { ...look, dark: true }).firstElementChild!.getAttribute('opacity'))).toBeLessThanOrEqual(0.45)
    expect(ink.getAttribute('style')).toBeNull()
    expect(drawMark(rects, { ...look, note: true }).querySelectorAll('rect')).toHaveLength(4)
    expect(drawMark(rects, { ...look, color: null, outline: '#00f' }).querySelectorAll('g')).toHaveLength(1)
  })
  it('go into a note as a quote with a link back, whatever is in the words', () => {
    const q = { text: 'One <b>\nTwo', note: 'mine', noteId: 'n1', title: 'T', label: 'T, "Chapter" 1', passage: { book: 'k', cfi: 'epubcfi(/6/4!/4/2,/1:3,/1:9)' } }
    const [quote, mine] = quoteBlocks(q) as { type: string; content: { content: { type: string; attrs?: object }[] }[] }[]
    expect([quote.type, quote.content.length, mine.type]).toEqual(['blockquote', 3, 'paragraph'])
    expect(quote.content[2].content[1]).toEqual({ type: 'noteLink', attrs: { noteId: 'n1', title: 'T', label: q.label, book: 'k', place: q.passage.cfi } })
    const box = document.createElement('div')
    box.innerHTML = quoteHtml(q)
    expect(box.querySelector('b')).toBeNull()
    const link = box.querySelector<HTMLElement>('[data-note-link=n1]')!
    expect([link.getAttribute('place'), link.getAttribute('label'), link.textContent]).toEqual([q.passage.cfi, q.label, q.label])
  })
})

describe('ink in books', () => {
  const stroke = (id: string): Stroke => ({ id, tool: 'pen', color: '#000', size: 3, pts: [1, 1, 0.5, DRAWING_WIDTH, 9, 0.5] })
  const mark = { book: 'k', cfi: 'epubcfi(/6/4!/4/2,/1:3,/1:9)', fraction: 0, label: '', text: 'words', color: 'yellow' as const, note: '', at: 1 }
  const drawn = () => {
    const doc = new Y.Doc()
    highlightsOf(doc).set('h', { ...mark, drawingId: passageInk('h') })
    getStrokes(doc, passageInk('h')).push([stroke('a'), stroke('b')])
    getDrawingMeta(doc).set(passageInk('h'), { height: 800 })
    getStrokes(doc, pageInk('k', 3)).push([stroke('c')])
    return doc
  }
  it('goes with its highlight, and comes back with it', () => {
    const doc = drawn()
    const putBack = removeHighlight(doc, 'h')!
    expect([highlightsOf(doc).size, getStrokes(doc, passageInk('h')).length, getDrawingMeta(doc).size]).toEqual([0, 0, 0])
    expect(getStrokes(doc, pageInk('k', 3)).length).toBe(1)
    putBack(doc)
    expect(drawingOf(doc, listHighlights(doc, 'k')[0])).toBe(passageInk('h'))
    expect(getStrokes(doc, passageInk('h')).toArray().map((s) => s.id)).toEqual(['a', 'b'])
    expect(getDrawingMeta(doc).get(passageInk('h'))).toEqual({ height: 800 })
  })
  it('isn’t in the undo history of the note', () => {
    const doc = drawn()
    getStrokes(doc, 'own').push([stroke('n')])
    const um = createUndoManager(doc)
    doc.transact(() => getStrokes(doc, pageInk('k', 3)).push([stroke('d')]), DRAW_ORIGIN)
    expect(um.undoStack).toHaveLength(0)
    doc.transact(() => getStrokes(doc, 'own').push([stroke('m')]), DRAW_ORIGIN)
    expect(um.undoStack).toHaveLength(1)
  })
  it('is encrypted with the note, and readable again when it leaves the folder', async () => {
    const [key, stored, open] = [await newFolderKey(), drawn(), new Y.Doc()]
    const sealed = new SealedNote(stored, open, key, 'f', 'n')
    sealed.delayMs = 0
    await vi.waitFor(() => expect([getStrokes(open, passageInk('h')).length, hasPlainContent(stored)]).toEqual([2, false]))
    sealed.destroy?.()
    expect(await unsealNote(stored, key, 'n')).toBe(true)
    expect([highlightsOf(stored).get('h')?.drawingId, getStrokes(stored, passageInk('h')).length, getStrokes(stored, pageInk('k', 3)).length]).toEqual([passageInk('h'), 2, 1])
  })
})

describe('selected words and the highlight they are in', () => {
  const range = (a: number, b: number) => {
    const t = document.querySelector('#shared')!.firstChild!
    const r = document.createRange()
    r.setStart(t, a)
    r.setEnd(t, b)
    return r
  }
  it('counts the characters they share', () => {
    document.body.innerHTML = '<p id="shared">0123456789</p>'
    expect(sharedText(range(2, 6), range(0, 10))).toBe(4)
    expect(sharedText(range(0, 10), range(2, 6))).toBe(4)
    expect(sharedText(range(0, 5), range(3, 9))).toBe(2)
    expect(sharedText(range(3, 9), range(0, 5))).toBe(2)
    expect(sharedText(range(0, 3), range(3, 9))).toBe(0)
    expect(sharedText(range(6, 9), range(0, 3))).toBe(0)
  })
})
