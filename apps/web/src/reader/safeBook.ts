import type { Book } from './foliate/view.js'

/**
 * A book is a small website somebody else made: its chapters are shown in a frame that belongs to
 * the app, so a script in one could read your notes. Every chapter therefore passes through here
 * before it's shown: it's put in a page of our own (`cleanDocument`) with a policy that allows no scripts and nothing from the
 * internet, and what could run or load something is taken out as well.
 *
 * Elements are emptied, never removed: a place in a book (CFI) counts elements, so removing one
 * would move every place after it.
 */

const XHTML = 'http://www.w3.org/1999/xhtml'
const XLINK = 'http://www.w3.org/1999/xlink'

export const CHAPTER_POLICY =
  "default-src 'none'; img-src blob: data:; media-src blob: data:; font-src blob: data:; style-src blob: data: 'unsafe-inline'; form-action 'none'; base-uri 'none'"

/** What browsers make of the sizes with a name, at the usual 16px. */
const NAMED: Record<string, number> = { 'xx-small': 0.5625, 'x-small': 0.625, small: 0.8125, medium: 1, large: 1.125, 'x-large': 1.5, 'xx-large': 2, 'xxx-large': 3 }
// (nothing in it may run on for long: a book could be made to hang the app)
const FIXED_SIZE = /(?<![\w-])(font-size\s*:\s*|font\s*:[^:;{}"',/]*?(?<![\w.-]))(?:(\d{0,6}\.?\d{1,6})(px|pt)|((?:xx?-)?small|medium|(?:xx?x?-)?large))(?![\w-])/gi
/** Sizes in px and pt, and those with a name (medium, large), follow the reader's text size (they'd stay put otherwise). */
export const scalableSizes = (css: string) =>
  css.replace(FIXED_SIZE, (_, p: string, n: string | undefined, unit: string | undefined, name: string | undefined) => `${p}${name ? NAMED[name.toLowerCase()] : +(Number(n) / (unit!.toLowerCase() === 'pt' ? 12 : 16)).toFixed(4)}rem`)

/** Take out of a chapter what could run, load something from outside, or leave the page. */
function strip(root: Element) {
  for (const el of [root, ...root.querySelectorAll('*')]) {
    const name = el.localName.toLowerCase()
    for (const a of [...el.attributes]) {
      const n = a.localName.toLowerCase()
      const v = a.value.replace(/[\u0000-\u0020]+/g, '').toLowerCase()
      if (n.startsWith('on') || n === 'srcdoc' || n === 'ping' || v.startsWith('javascript:')) el.removeAttributeNode(a)
      // an SVG animation can put a link in place later
      else if (n === 'attributename' && /href/.test(v)) el.removeAttributeNode(a)
    }
    if (name === 'script') {
      el.textContent = ''
      for (const a of [...el.attributes]) el.removeAttributeNode(a)
      el.setAttribute('type', 'text/plain')
    } else if (name === 'iframe' || name === 'frame' || name === 'object' || name === 'embed') {
      for (const a of ['src', 'data']) el.removeAttribute(a)
    } else if (name === 'meta') {
      if (el.hasAttribute('http-equiv')) el.removeAttribute('http-equiv')
    } else if (name === 'base') {
      el.removeAttribute('href')
    } else if (name === 'style') {
      if (el.textContent) el.textContent = scalableSizes(el.textContent)
    } else if (name === 'a' && !el.hasAttribute('href')) {
      // a link in an SVG picture: as a plain one, so the reader follows it instead of the frame
      const to = el.getAttributeNS(XLINK, 'href')
      if (to) {
        el.removeAttributeNS(XLINK, 'href')
        el.setAttribute('href', to)
      }
    }
    const style = el.getAttribute('style')
    if (style && /font/i.test(style)) el.setAttribute('style', scalableSizes(style))
  }
}

const html = (doc: Document, name: string) => doc.createElementNS(XHTML, name)
const is = (el: Element, name: string) => el.namespaceURI === XHTML && el.localName === name

/**
 * A chapter put into a page of our own: <html>, a real <head> that starts with the policy, <body>.
 * The book's own page can't be trusted with it: anything before the policy (a style sheet that
 * makes scripts, in a processing instruction), or a <head> that isn't one, would get round it.
 */
export function cleanDocument(given: Document): Document {
  const root = given.documentElement
  const xml = !(given.contentType === 'text/html')
  // (HTML always parses to a real <html>, <head> and <body>)
  const doc = xml ? new DOMParser().parseFromString(`<html xmlns="${XHTML}"><head></head><body></body></html>`, 'application/xhtml+xml') : given
  const head = doc.documentElement.children[0]
  if (xml && root) {
    const body = doc.documentElement.children[1]
    const copy = (from: Element, to: Element) => {
      for (const a of from.attributes) if (a.name !== 'xmlns') to.setAttributeNS(a.namespaceURI, a.name, a.value)
      for (const n of from.childNodes) to.append(doc.importNode(n, true))
    }
    if (is(root, 'html')) {
      for (const a of root.attributes) if (a.name !== 'xmlns') doc.documentElement.setAttributeNS(a.namespaceURI, a.name, a.value)
      const heads = [...root.children].filter((c) => is(c, 'head'))
      const bodies = [...root.children].filter((c) => is(c, 'body'))
      if (heads[0]) copy(heads[0], head)
      if (bodies[0]) copy(bodies[0], body)
      else for (const c of root.children) if (c !== heads[0]) body.append(doc.importNode(c, true))
    } else {
      // a picture (SVG) as a page of its own
      body.append(doc.importNode(root, true))
      body.setAttribute('style', 'margin:0')
      const box = root.getAttribute('viewBox')?.trim().split(/[\s,]+/) ?? []
      if (box.length === 4) {
        const size = html(doc, 'meta')
        size.setAttribute('name', 'viewport')
        size.setAttribute('content', `width=${box[2]}, height=${box[3]}`)
        head.append(size)
      }
    }
    const walk = doc.createTreeWalker(doc, NodeFilter.SHOW_PROCESSING_INSTRUCTION)
    const found: Node[] = []
    while (walk.nextNode()) found.push(walk.currentNode)
    for (const n of found) (n as ChildNode).remove()
  }
  strip(doc.documentElement)
  const meta = html(doc, 'meta')
  meta.setAttribute('http-equiv', 'Content-Security-Policy')
  meta.setAttribute('content', CHAPTER_POLICY)
  head.prepend(meta)
  return doc
}

/** A chapter's file made safe to show. */
export function cleanChapter(text: string, type: string): { text: string; type: string } {
  const parse = (k: DOMParserSupportedType) => new DOMParser().parseFromString(text, k)
  let doc = /svg/i.test(type) ? parse('image/svg+xml') : /xml/i.test(type) ? parse('application/xhtml+xml') : parse('text/html')
  if (doc.contentType !== 'text/html' && (doc.querySelector('parsererror') || !doc.documentElement?.namespaceURI)) doc = parse('text/html')
  doc = cleanDocument(doc)
  if (doc.contentType === 'text/html') return { type: 'text/html;charset=utf-8', text: (doc.doctype ? '<!DOCTYPE html>' : '') + doc.documentElement.outerHTML }
  return { type: 'application/xhtml+xml', text: new XMLSerializer().serializeToString(doc) }
}

/** Shown in place of a chapter that's missing or damaged: the rest of the book can still be read. */
const MISSING = `<html xmlns="${XHTML}"><head><title></title></head><body><p>This part of the book can’t be read.</p></body></html>`

/** The book, with every chapter made safe on its way to the page. Never show a book without this. */
export function safeBook(book: Book): Book {
  // sizes in the book's style sheets
  book.transformTarget?.addEventListener('data', (e) => {
    const d = (e as CustomEvent<{ data: unknown; type: string }>).detail
    if (d.type === 'text/css') d.data = Promise.resolve(d.data).then((css) => (typeof css === 'string' ? scalableSizes(css) : css))
  })
  for (const s of book.sections) {
    const { load, unload, createDocument } = s
    let shown: string | null = null
    const drop = () => {
      if (shown) URL.revokeObjectURL(shown)
      shown = null
    }
    if (load)
      s.load = async () => {
        let page: { text: string; type: string }
        try {
          const src = await load.call(s)
          if (typeof src !== 'string' || !src) throw new Error('nothing there')
          const blob = await (await fetch(src)).blob()
          page = cleanChapter(await blob.text(), blob.type)
        } catch (e) {
          console.warn('A part of the book couldn’t be read', e)
          page = cleanChapter(MISSING, 'application/xhtml+xml')
        }
        drop()
        return (shown = URL.createObjectURL(new Blob([page.text], { type: page.type })))
      }
    s.unload = () => {
      drop()
      unload?.call(s)
    }
    if (createDocument) s.createDocument = async () => {
        const doc = await Promise.resolve(createDocument.call(s)).catch(() => null)
        // (missing: as `load` shows it, so searching goes on past it)
        return cleanDocument(doc?.documentElement ? doc : new DOMParser().parseFromString(MISSING, 'application/xhtml+xml'))
      }
  }
  return book
}
