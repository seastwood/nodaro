import { DOMParser } from 'linkedom'
import { readZip, type ZipEntry } from './zip'

/**
 * A place in an EPUB, between Nodaro's reader and KOReader's
 * ==========================================================
 *
 * Nodaro keeps a place as an EPUB CFI (`epubcfi(/6/8!/4/2/6/1:12)`: steps by number), KOReader as a
 * path by name (`/body/DocFragment[4]/body/div/p[3]/text().12`: DocFragment is the chapter's place
 * in the spine). The book itself says which is which.
 *
 * - Going to KOReader, the start of the paragraph: KOReader goes to the start of the book for a path
 *   it can't find, so nothing it might count differently is in it.
 * - Coming from KOReader, as far as the path can be followed: at worst the start of the chapter.
 */

const nameOf = (el: Element) => el.tagName.replace(/^.*:/, '').toLowerCase()
const kids = (el: Element, name: string) => [...el.children].filter((c) => nameOf(c) === name)
const xml = (text: string) => new DOMParser().parseFromString(text, 'text/xml').documentElement as unknown as Element | null

/** What KOReader lays out with elements of its own, or as one picture: a path stops there. */
const OPAQUE = new Set(['table', 'svg', 'math', 'ruby'])

/** larger than any chapter: a small file could unpack to fill the server's memory */
const MAX_FILE = 32 * 1024 * 1024
const textOf = (e: ZipEntry | undefined) => e?.data(MAX_FILE).toString('utf8') ?? ''

interface Chapter {
  /** its itemref's step in the package document */
  step: string
  entry: ZipEntry | undefined
}

export class EpubPlaces {
  private chapters: Chapter[] = []
  private bodies = new Map<number, Element | null>()

  /** Throws when it isn't an EPUB that can be read. */
  constructor(file: Buffer) {
    const files = new Map(readZip(file).map((e) => [e.name, e]))
    const read = (name: string) => xml(textOf(files.get(name)))
    const container = read('META-INF/container.xml')
    const opfPath = [...(container?.querySelectorAll('*') ?? [])].find((e) => nameOf(e) === 'rootfile')?.getAttribute('full-path') ?? ''
    const opf = read(opfPath)
    const manifest = opf && kids(opf, 'manifest')[0]
    const spine = opf && kids(opf, 'spine')[0]
    if (!opf || !manifest || !spine) throw new Error('not an EPUB')
    const hrefs = new Map(kids(manifest, 'item').map((i) => [i.getAttribute('id') ?? '', (i.getAttribute('href') ?? '').replace(/&amp;/g, '&')]))
    const top = `/${([...opf.children].indexOf(spine) + 1) * 2}`
    ;[...spine.children].forEach((ref, i) => {
      const href = hrefs.get(ref.getAttribute('idref') ?? '')
      // (KOReader doesn't count one that isn't in the book's list of files)
      if (nameOf(ref) !== 'itemref' || href === undefined) return
      this.chapters.push({ step: `${top}/${(i + 1) * 2}`, entry: files.get(resolve(opfPath, href)) })
    })
  }

  private body(n: number): Element | null {
    if (!this.bodies.has(n)) {
      let body: Element | undefined
      try {
        const root = xml(textOf(this.chapters[n]?.entry))
        if (root && nameOf(root) === 'html') body = kids(root, 'body')[0]
      } catch {
        /* damaged, or too large: only which chapter it is */
      }
      this.bodies.set(n, body ?? null)
    }
    return this.bodies.get(n)!
  }

  /** KOReader's path as a CFI; null when its chapter isn't in this book. `whole`: all of it was there, to the paragraph; `missing`: it names an element that isn't. */
  toCfi(path: string): { cfi: string; whole: boolean; missing?: boolean } | null {
    const m = /^\/body\/DocFragment(?:\[(\d+)\])?(.*)$/.exec(path)
    const n = m ? Number(m[1] ?? 1) - 1 : -1
    const c = this.chapters[n]
    if (!m || !c) return null
    let el = this.body(n)
    if (!el) return { cfi: `epubcfi(${c.step}!/4)`, whole: false }
    // (the reader puts every chapter in a page with a head and a body)
    let steps = '/4'
    const parts = m[2].replace(/\.\d+$/, '').split('/').slice(2)
    let followed = 0
    let missing = false
    for (const part of parts) {
      const [, name, no] = /^([^[\]]+?)(?:\[(\d+)\])?$/.exec(part) ?? []
      if (!name) break
      if (name === 'text()') {
        // (it leaves out text that is only spaces)
        const text = textsOf(el).filter((t) => t.text.trim())[Number(no ?? 1) - 1]
        const at = Number(/\.(\d+)$/.exec(m[2])?.[1] ?? 0)
        if (text) {
          steps += `/${text.step}:${Math.min(at, text.text.length)}`
          followed++
        }
        break
      }
      const next: Element | undefined = kids(el, name.toLowerCase())[Number(no ?? 1) - 1]
      if (!next) {
        // (KOReader adds elements of its own, like `autoBoxing`, and lays some out its own way)
        missing = !OPAQUE.has(nameOf(el)) && /^[a-z][a-z0-9]*$/.test(name)
        break
      }
      steps += `/${([...el.children].indexOf(next) + 1) * 2}`
      followed++
      el = next
    }
    return { cfi: `epubcfi(${c.step}!${steps})`, whole: parts.length > 0 && followed === parts.length, ...(missing ? { missing } : {}) }
  }

  /** A CFI (the start of it) as KOReader's path; null when its chapter isn't in this book. */
  toPath(cfi: string): string | null {
    const at = startOf(cfi)
    const [chapter, inside = ''] = at.split('!')
    const n = this.chapters.findIndex((c) => c.step === chapter)
    if (n < 0) return null
    const body = this.body(n)
    let path = `/body/DocFragment[${n + 1}]`
    if (!body) return `${path}.0`
    let el: Element = body
    path += '/body'
    // (the first step is the body)
    for (const [, step] of [...inside.matchAll(/\/(\d+)/g)].slice(1)) {
      const next: Element | undefined = Number(step) % 2 === 0 ? el.children[Number(step) / 2 - 1] : undefined
      // (a name it could take for something else)
      if (!next || !/^[a-z][a-z0-9]*$/.test(next.tagName)) break
      const same = kids(el, nameOf(next))
      path += `/${nameOf(next)}${same.length > 1 ? `[${same.indexOf(next) + 1}]` : ''}`
      if (OPAQUE.has(nameOf(next))) break
      el = next
    }
    return `${path}.0`
  }

  /** About how far into the book the chapter of a CFI is: where it starts and ends, 0 to 1. */
  span(cfi: string): [number, number] | null {
    const n = this.chapters.findIndex((c) => c.step === startOf(cfi).split('!')[0])
    const sizes = this.chapters.map((c) => c.entry?.size ?? 0)
    const all = sizes.reduce((a, b) => a + b, 0)
    if (n < 0 || !all) return null
    const before = sizes.slice(0, n).reduce((a, b) => a + b, 0)
    return [before / all, (before + sizes[n]) / all]
  }
}

/** Which page of a comic a CFI is, from 1. */
export function comicPage(cfi: string): number | null {
  const step = /^\/6\/(\d+)/.exec(startOf(cfi))?.[1]
  return step ? Number(step) / 2 : null
}
export const comicCfi = (page: number) => `epubcfi(/6/${page * 2})`

/** The start of a CFI, without the names in it: `epubcfi(P,S,E)` is from P+S to P+E. */
function startOf(cfi: string): string {
  const plain = (/^epubcfi\((.*)\)$/.exec(cfi)?.[1] ?? '').replace(/\[(?:\^.|[^\]^])*\]/g, '')
  const [parent, start = ''] = plain.split(',')
  return parent + start
}

/** The texts between an element's children, each with its step: what's between two elements is one. */
function textsOf(el: Element): { step: number; text: string }[] {
  const out = [{ step: 1, text: '' }]
  for (const c of el.childNodes) {
    if (c.nodeType === 1) out.push({ step: out.length * 2 + 1, text: '' })
    // (linkedom leaves named characters like &nbsp; as they're written: each is one)
    else if (c.nodeType === 3 || c.nodeType === 4) out[out.length - 1].text += (c.textContent ?? '').replace(/&\w+;/g, '\u00a0')
  }
  return out
}

/** A file's name in the zip, from a link in the package document. */
function resolve(from: string, href: string): string {
  try {
    return decodeURIComponent(new URL(href, `http://x/${from.split('/').map(encodeURIComponent).join('/')}`).pathname.slice(1))
  } catch {
    return href
  }
}
