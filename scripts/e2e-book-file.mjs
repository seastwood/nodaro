// The book the browser checks of the reader open (e2e-books.mjs, e2e-book-highlights.mjs), made here.

// --- a zip (stored, not compressed) and the book in it ---
const crc = (b) => {
  let c = ~0
  for (const x of b) {
    c ^= x
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}
export function zip(files) {
  const parts = []
  const dir = []
  let at = 0
  for (const [name, text] of files) {
    const n = Buffer.from(name)
    const d = Buffer.from(text)
    const h = Buffer.alloc(26)
    h.writeUInt16LE(20, 0)
    h.writeUInt32LE(crc(d), 10)
    h.writeUInt32LE(d.length, 14)
    h.writeUInt32LE(d.length, 18)
    h.writeUInt16LE(n.length, 22)
    const c = Buffer.alloc(16)
    c.writeUInt32LE(at, 12)
    dir.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), h, c.subarray(2), n]))
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), h, n, d])
    parts.push(local)
    at += local.length
  }
  const cd = Buffer.concat(dir)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, cd, end])
}
export const words = 'The harbour lights came on one by one while the tide went out and the boats settled into the mud, and nobody on the quay said anything about the storm. '
const chapter = (n) =>
  `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>c${n}</title><link rel="stylesheet" href="s.css"/><script>parent.hacked=${n}</script></head><body onload="parent.hacked='onload'"><h1 id="top">Chapter ${n}</h1>${Array.from({ length: 24 }, (_, i) => `<p>${n}.${i} ${words.repeat(3)}${n === 3 && i === 20 ? 'A lighthouse keeper waved.' : ''}</p>`).join('')}<p><a href="c1.xhtml">To the start</a></p><img src="x" onerror="parent.hacked='img'"/></body></html>`
export const N = 4
/** `to`: where in a chapter's file the contents lead */
const book = (to = '') => zip([
  ['mimetype', 'application/epub+zip'],
  ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="o/b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
  ['o/b.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">x</dc:identifier><dc:title>The Quiet Harbour</dc:title><dc:creator>Ada Writer</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="cover" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="s" href="s.css" media-type="text/css"/>${Array.from({ length: N }, (_, i) => `<item id="c${i + 1}" href="c${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${Array.from({ length: N }, (_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>`],
  ['o/nav.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${Array.from({ length: N }, (_, i) => `<li><a href="c${i + 1}.xhtml${to}">Chapter ${i + 1}</a></li>`).join('')}</ol></nav></body></html>`],
  ['o/s.css', 'p{font-size:medium;color:#000} h1{font-size:x-large;color:#800}'],
  ['o/cover.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 90" width="60" height="90"><rect width="60" height="90" fill="#25506b"/><circle cx="30" cy="35" r="14" fill="#f2c14e"/></svg>'],
  ...Array.from({ length: N }, (_, i) => [`o/c${i + 1}.xhtml`, chapter(i + 1)]),
])
export const epub = book()
/** the same, with contents that lead to its headings, as in many books */
export const linkedEpub = book('#top')
const X = 'xmlns="http://www.w3.org/1999/xhtml"'
/** a book with fixed pages: two, 300 × 450 */
export const fixedEpub = zip([
  ['mimetype', 'application/epub+zip'],
  ['META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="b.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
  ['b.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">f</dc:identifier><dc:title>Fixed</dc:title><dc:language>en</dc:language><meta property="rendition:layout">pre-paginated</meta></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'],
  ...['a', 'b'].map((n) => [`${n}.xhtml`, `<?xml version="1.0"?><html ${X}><head><title>${n}</title><meta name="viewport" content="width=300, height=450"/></head><body style="margin:0"><p style="margin:120px 30px">Page ${n} has some words to mark</p></body></html>`]),
])
