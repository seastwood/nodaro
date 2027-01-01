import { makeZip, type ZipEntry } from './zip'

/**
 * An EPUB file (version 3, with the older contents list too, for readers that want it)
 * ===================================================================================
 *
 * Put together from chapters that are HTML already (lib/epubExport.ts makes them from notes): each
 * becomes a page of valid XHTML, with a cover, a title page and contents.
 */
export interface EpubPicture {
  /** its file name in the book, "picture-1.jpg" */
  name: string
  mime: 'image/jpeg' | 'image/png' | 'image/gif'
  data: Uint8Array
}
export interface EpubChapter {
  /** its file name in the book, "chapter-1.xhtml" */
  file: string
  title: string
  /** how many parts it's in */
  depth: number
  /** what's under the title; not there: a part, with only its name */
  body?: Element
}
export interface EpubBook {
  /** the same for every export of the same book */
  id: string
  title: string
  author: string
  language: string
  cover: EpubPicture | null
  chapters: EpubChapter[]
  pictures: EpubPicture[]
  modified?: Date
}

/** Characters XML can't have, not even escaped. */
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
const esc = (s: string) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const STYLE = `body { line-height: 1.5; margin: 0 4%; }
h1 { font-size: 1.6em; line-height: 1.25; margin: 1.5em 0 1em; }
h2 { font-size: 1.3em; } h3 { font-size: 1.15em; } h4, h5, h6 { font-size: 1em; }
h1, h2, h3, h4, h5, h6 { break-after: avoid; page-break-after: avoid; }
p { margin: 0 0 0.7em; }
figure { margin: 1em 0; break-inside: avoid; page-break-inside: avoid; }
img { max-width: 100%; height: auto; }
figure.sized img { width: 100%; }
blockquote { margin: 0.7em 0; padding-left: 1em; border-left: 3px solid #999; }
.note-box { padding: 0.5em 1em; border: 1px solid #1a66d6; border-left-width: 5px; }
.note-box.box-tip { border-color: #1f8a3b; } .note-box.box-important { border-color: #8a3ccf; } .note-box.box-warning { border-color: #d66a00; }
.box-title { font-weight: bold; break-after: avoid; page-break-after: avoid; }
pre { white-space: pre-wrap; font-size: 0.9em; }
.formula { margin: 1em 0; text-align: center; }
table { border-collapse: collapse; margin: 1em 0; }
th, td { border: 1px solid #999; padding: 0.3em 0.5em; text-align: left; vertical-align: top; }
th p, td p { margin: 0; }
ul.tasks { list-style: none; padding-left: 0; }
ul.tasks div, ul.tasks p { display: inline; }
.title-page, .part { text-align: center; margin-top: 30%; }
.author { font-size: 1.2em; }
.cover { margin: 0; text-align: center; }
.cover img { max-height: 100vh; }
nav ol { list-style: none; padding-left: 1em; }
`

/** Contents as a tree: what's in a part goes under it. */
interface Item {
  chapter: EpubChapter
  inside: Item[]
}
function tree(chapters: EpubChapter[]): Item[] {
  const top: Item[] = []
  const path: Item[] = []
  for (const chapter of chapters) {
    const item = { chapter, inside: [] }
    path.length = Math.min(path.length, chapter.depth)
    ;(path.at(-1)?.inside ?? top).push(item)
    if (!chapter.body) path.push(item)
  }
  return top
}

export function makeEpub(b: EpubBook): Uint8Array {
  const lang = esc(b.language)
  const page = (title: string, body: string, attrs = '') =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}" xml:lang="${lang}"><head><meta charset="UTF-8"/><title>${esc(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body${attrs}>${body}</body></html>`
  const xml = new XMLSerializer()
  // (as one, without the element itself: each child on its own would say its namespace again)
  const inside = (el: Element) => clean(xml.serializeToString(el)).replace(/^<[^>]*>|<\/[^>]*>$/g, '')

  const pages: { file: string; text: string; id: string; props?: string }[] = []
  if (b.cover) pages.push({ id: 'cover', file: 'cover.xhtml', text: page(b.title, `<div class="cover"><img src="${esc(b.cover.name)}" alt="${esc(`Cover of ${b.title}`)}"/></div>`, ' epub:type="cover"') })
  pages.push({ id: 'title', file: 'title.xhtml', text: page(b.title, `<div class="title-page"><h1>${esc(b.title)}</h1>${b.author ? `<p class="author">${esc(b.author)}</p>` : ''}</div>`, ' epub:type="titlepage"') })
  const contents = tree(b.chapters)
  const list = (items: Item[]): string => `<ol>${items.map((i) => `<li><a href="${esc(i.chapter.file)}">${esc(i.chapter.title)}</a>${i.inside.length ? list(i.inside) : ''}</li>`).join('')}</ol>`
  pages.push({ id: 'nav', file: 'nav.xhtml', props: 'nav', text: page('Contents', `<nav epub:type="toc" id="toc"><h1>Contents</h1>${list(contents)}</nav>`) })
  b.chapters.forEach((c, i) => {
    const body = c.body ? inside(c.body) : ''
    pages.push({
      id: `c${i + 1}`,
      file: c.file,
      text: c.body ? page(c.title, `<section epub:type="chapter"><h1>${esc(c.title)}</h1>${body}</section>`) : page(c.title, `<section epub:type="part" class="part"><h1>${esc(c.title)}</h1></section>`),
      // (said in the list of files, as the format asks)
      ...(body.includes('<math') ? { props: 'mathml' } : {}),
    })
  })

  let n = 0
  const points = (items: Item[]): string =>
    items.map((i) => `<navPoint id="p${++n}" playOrder="${n}"><navLabel><text>${esc(i.chapter.title)}</text></navLabel><content src="${esc(i.chapter.file)}"/>${points(i.inside)}</navPoint>`).join('')
  const deep = (items: Item[]): number => (items.length ? 1 + Math.max(...items.map((i) => deep(i.inside))) : 0)
  const ncx = `<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${lang}"><head><meta name="dtb:uid" content="${esc(b.id)}"/><meta name="dtb:depth" content="${Math.max(1, deep(contents))}"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${esc(b.title)}</text></docTitle><navMap>${points(contents)}</navMap></ncx>`

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">${esc(b.id)}</dc:identifier>
<dc:title>${esc(b.title)}</dc:title>
<dc:language>${lang}</dc:language>
${b.author ? `<dc:creator>${esc(b.author)}</dc:creator>\n` : ''}<meta property="dcterms:modified">${(b.modified ?? new Date()).toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
${b.cover ? '<meta name="cover" content="cover-picture"/>\n' : ''}</metadata>
<manifest>
<item id="css" href="style.css" media-type="text/css"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
${b.cover ? `<item id="cover-picture" href="${esc(b.cover.name)}" media-type="${b.cover.mime}" properties="cover-image"/>\n` : ''}${b.pictures.map((p, i) => `<item id="i${i + 1}" href="${esc(p.name)}" media-type="${p.mime}"/>\n`).join('')}${pages.map((p) => `<item id="${p.id}" href="${esc(p.file)}" media-type="application/xhtml+xml"${p.props ? ` properties="${p.props}"` : ''}/>`).join('\n')}
</manifest>
<spine toc="ncx">
${pages.map((p) => `<itemref idref="${p.id}"/>`).join('\n')}
</spine>
</package>`

  const files: ZipEntry[] = [
    // (first, and as it is: how a reader knows it's an EPUB)
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>' },
    { name: 'EPUB/book.opf', data: opf },
    { name: 'EPUB/toc.ncx', data: ncx },
    { name: 'EPUB/style.css', data: STYLE },
    ...pages.map((p) => ({ name: `EPUB/${p.file}`, data: p.text })),
    ...[...(b.cover ? [b.cover] : []), ...b.pictures].map((p) => ({ name: `EPUB/${p.name}`, data: p.data })),
  ]
  return makeZip(files)
}
