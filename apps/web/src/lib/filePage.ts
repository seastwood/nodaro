import { cleanChapter } from '../reader/safeBook'

/** A text file's words: by its byte-order mark, what a web page says of itself, UTF-8, or else the old Windows one. */
export function decodeText(data: ArrayBuffer): string {
  const b = new Uint8Array(data)
  const as = (label: string) => new TextDecoder(label).decode(b)
  if (b[0] === 0xff && b[1] === 0xfe) return as('utf-16le')
  if (b[0] === 0xfe && b[1] === 0xff) return as('utf-16be')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b)
  } catch {
    const said = /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]{2,40})/i.exec(new TextDecoder('windows-1252').decode(b.subarray(0, 4096)))?.[1]
    try {
      return as(said && !/^utf-?8$/i.test(said) ? said : 'windows-1252')
    } catch {
      return as('windows-1252') // (a name no browser knows)
    }
  }
}

/**
 * A web page from a file, to show in a closed-off frame: cleaned as a book's chapter is, and its links only go to
 * places in it. Any other would put a live website in the frame, looking like the file.
 */
export function pageToShow(html: string): string {
  const doc = new DOMParser().parseFromString(cleanChapter(html, 'text/html').text, 'text/html')
  for (const el of doc.querySelectorAll('*')) {
    // (an SVG can change a link's address later)
    if (/^(animate|set|animatemotion|animatetransform)$/i.test(el.localName)) {
      el.remove()
      continue
    }
    if (!/^(a|area)$/i.test(el.localName)) continue
    const to = el.getAttribute('href') ?? ''
    for (const a of [...el.attributes]) if (/(^|:)href$|^(target|ping)$/i.test(a.name)) el.removeAttributeNode(a)
    // (a plain "#part" would be taken as a part of the app's own address)
    if (/^#./.test(to)) el.setAttribute('href', `about:srcdoc${to}`)
  }
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`
}
