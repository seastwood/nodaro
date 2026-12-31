import { escape } from './feeds'
import { writeZip } from './zip'

/** A newspaper as an EPUB: a front page with what's in it, then a page per article, in sections. */

export interface PaperPicture {
  name: string
  mime: string
  data: Buffer
}
export interface PaperArticle {
  title: string
  /** "Ann · 31 Dec, 06:00" */
  by: string
  url: string | null
  /** a sentence or two for the front page */
  lead: string
  /** clean XHTML (toXhtml in feeds.ts) */
  xhtml: string
}
export interface Paper {
  id: string
  name: string
  date: string
  language: string
  /** lines for the top of the front page: your to-dos */
  todos: string[]
  sections: { title: string; articles: PaperArticle[] }[]
  /** what's missing, in words */
  missing: string[]
  pictures: PaperPicture[]
  at: Date
}

const STYLE = `body { line-height: 1.5; margin: 0 4%; }
h1 { font-size: 1.5em; line-height: 1.25; margin: 0.6em 0 0.4em; }
h2 { font-size: 1.2em; } h3 { font-size: 1.1em; } h4 { font-size: 1em; }
h1, h2, h3, h4 { page-break-after: avoid; break-after: avoid; }
p { margin: 0 0 0.7em; }
img { max-width: 100%; height: auto; }
figure { margin: 1em 0; page-break-inside: avoid; break-inside: avoid; }
figcaption, .by, .small { font-size: 0.85em; }
blockquote { margin: 0.7em 0; padding-left: 1em; border-left: 3px solid #999; }
pre { white-space: pre-wrap; font-size: 0.85em; }
table { border-collapse: collapse; margin: 1em 0; }
th, td { border: 1px solid #999; padding: 0.3em 0.5em; text-align: left; vertical-align: top; }
.name { text-align: center; font-size: 2em; margin: 0.8em 0 0; }
.date { text-align: center; border-top: 1px solid #999; border-bottom: 3px double #999; padding: 0.3em 0; margin: 0.5em 0 1.2em; }
.section { font-size: 0.85em; letter-spacing: 0.06em; text-transform: uppercase; margin: 0.5em 0 0; }
.front h2 { border-bottom: 1px solid #999; margin-top: 1.4em; }
.front h3 { margin: 0.8em 0 0.2em; }
nav ol { list-style: none; padding-left: 1em; }
`

export function paperEpub(p: Paper): Buffer {
  const title = `${p.name} · ${p.date}`
  const page = (name: string, body: string, attrs = '') =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${escape(p.language)}" xml:lang="${escape(p.language)}"><head><meta charset="UTF-8"/><title>${escape(name)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body${attrs}>${body}</body></html>`
  let n = 0
  const sections = p.sections.map((s) => ({ ...s, articles: s.articles.map((a) => ({ ...a, file: `article-${++n}.xhtml` })) }))
  const front = page(
    title,
    `<h1 class="name">${escape(p.name)}</h1><p class="date">${escape(p.date)}</p>` +
      (p.todos.length ? `<h2>Your day</h2><ul>${p.todos.map((t) => `<li>${escape(t)}</li>`).join('')}</ul>` : '') +
      sections.map((s) => `<h2>${escape(s.title)}</h2>${s.articles.map((a) => `<h3><a href="${a.file}">${escape(a.title)}</a></h3>${a.lead ? `<p>${escape(a.lead)}</p>` : ''}`).join('')}`).join('') +
      p.missing.map((m) => `<p class="small">${escape(m)}</p>`).join(''),
    ' class="front"',
  )
  const pages = [
    { id: 'front', file: 'front.xhtml', text: front },
    ...sections.flatMap((s) =>
      s.articles.map((a) => ({
        id: a.file.replace('.xhtml', ''),
        file: a.file,
        text: page(a.title, `<p class="section">${escape(s.title)}</p><h1>${escape(a.title)}</h1>${a.by ? `<p class="by">${escape(a.by)}</p>` : ''}${a.xhtml}${a.url ? `<p class="small"><a href="${escape(a.url)}">Read it on the web</a></p>` : ''}`),
      })),
    ),
  ]
  const nav = page(
    'Contents',
    `<nav epub:type="toc" id="toc"><h1>Contents</h1><ol><li><a href="front.xhtml">Front page</a></li>${sections
      .map((s) => `<li><a href="${s.articles[0].file}">${escape(s.title)}</a><ol>${s.articles.map((a) => `<li><a href="${a.file}">${escape(a.title)}</a></li>`).join('')}</ol></li>`)
      .join('')}</ol></nav>`,
  )
  let k = 0
  const point = (label: string, file: string, inside = '') => `<navPoint id="n${++k}" playOrder="${k}"><navLabel><text>${escape(label)}</text></navLabel><content src="${file}"/>${inside}</navPoint>`
  // (KOReader goes by this one; numbers in reading order, so a section is numbered before its articles)
  const points = [point('Front page', 'front.xhtml')]
  for (const s of sections) {
    const head = point(s.title, s.articles[0].file).replace('</navPoint>', '')
    points.push(`${head}${s.articles.map((a) => point(a.title, a.file)).join('')}</navPoint>`)
  }
  const ncx = `<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${escape(p.id)}"/><meta name="dtb:depth" content="2"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${escape(title)}</text></docTitle><navMap>${points.join('')}</navMap></ncx>`
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">${escape(p.id)}</dc:identifier>
<dc:title>${escape(title)}</dc:title>
<dc:language>${escape(p.language)}</dc:language>
<dc:subject>Newspaper</dc:subject>
<dc:date>${p.at.toISOString().slice(0, 10)}</dc:date>
<meta property="dcterms:modified">${p.at.toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
</metadata>
<manifest>
<item id="css" href="style.css" media-type="text/css"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
${pages.map((x) => `<item id="${x.id}" href="${x.file}" media-type="application/xhtml+xml"/>`).join('\n')}
${p.pictures.map((x, i) => `<item id="i${i + 1}" href="${escape(x.name)}" media-type="${x.mime}"/>`).join('\n')}
</manifest>
<spine toc="ncx">
${pages.map((x) => `<itemref idref="${x.id}"/>`).join('\n')}
</spine>
</package>`
  return writeZip([
    // (first, and as it is: how a reader knows it's an EPUB)
    { name: 'mimetype', data: Buffer.from('application/epub+zip') },
    { name: 'META-INF/container.xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>') },
    { name: 'EPUB/book.opf', data: Buffer.from(opf) },
    { name: 'EPUB/toc.ncx', data: Buffer.from(ncx) },
    { name: 'EPUB/nav.xhtml', data: Buffer.from(nav) },
    { name: 'EPUB/style.css', data: Buffer.from(STYLE) },
    ...pages.map((x) => ({ name: `EPUB/${x.file}`, data: Buffer.from(x.text) })),
    ...p.pictures.map((x) => ({ name: `EPUB/${x.name}`, data: x.data })),
  ])
}
