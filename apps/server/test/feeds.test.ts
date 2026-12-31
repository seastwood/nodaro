import { DOMParser } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { isPrivateIp } from '../src/netGuard'
import { findMain, removeNoise } from '../src/webImport'
import { feedsInOpml, parseFeed, plain, toXhtml } from '../src/feeds'
import { parseHTML } from 'linkedom'

const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Harbour &amp; Sea</title><link>https://x.test/</link>
<item><title>Tom &amp;amp; Jerry&#8217;s boat</title><link>https://x.test/a?x=1&amp;y=2</link><guid isPermaLink="false">a-1</guid><pubDate>Thu, 31 Dec 2026 06:00:00 GMT</pubDate><dc:creator>Ann</dc:creator><description>Short</description><content:encoded><![CDATA[<p>Long &amp; whole <b>text</b></p>]]></content:encoded></item>
<item><description>&lt;p&gt;No title, &amp;amp; no link&lt;/p&gt;</description></item></channel></rss>`

describe('reading feeds', () => {
  it('RSS', () => {
    const f = parseFeed(RSS, 'https://x.test/feed')!
    expect(f.title).toBe('Harbour & Sea')
    expect(f.items[0]).toEqual({ id: 'a-1', title: 'Tom & Jerry’s boat', url: 'https://x.test/a?x=1&y=2', author: 'Ann', at: Date.UTC(2026, 11, 31, 6), html: '<p>Long &amp; whole <b>text</b></p>' })
    expect(f.items[1].title).toBe('No title, & no link')
  })
  it('Atom, RSS 1.0 and JSON Feed', () => {
    const atom = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><entry><id>i</id><title type="html">A &amp;lt; B</title><link rel="self" href="/self"/><link href="/one"/><updated>2026-12-30T00:00:00Z</updated><author><name>Bo</name></author><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Hi</p></div></content></entry><entry><id>j</id><title>Two</title><summary>1 &lt; 2</summary></entry></feed>`, 'https://y.test/f')!
    expect(atom.items[0]).toMatchObject({ id: 'i', title: 'A < B', url: 'https://y.test/one', author: 'Bo', at: Date.UTC(2026, 11, 30) })
    expect(atom.items[0].html).toContain('<p>Hi</p>')
    expect(plain(atom.items[1].html)).toBe('1 < 2')
    const rdf = parseFeed(`<rdf:RDF xmlns:rdf="r" xmlns="http://purl.org/rss/1.0/"><channel><title>Old</title></channel><item><title>One</title><link>https://z.test/1</link></item></rdf:RDF>`, 'https://z.test/')!
    expect(rdf.items[0].url).toBe('https://z.test/1')
    const json = parseFeed(JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', title: 'J', items: [{ id: 5, title: 'N', url: 'javascript:alert(1)', content_text: 'a<b' }] }), 'https://j.test/')!
    expect(json.items[0]).toMatchObject({ id: '5', title: 'N', url: null, html: 'a&lt;b' })
  })
  it('isn’t fooled by a page', () => {
    expect(parseFeed('<!doctype html><html><body>rss</body></html>', 'https://x.test/')).toBeNull()
    expect(parseFeed('{"a":1}', 'https://x.test/')).toBeNull()
  })
  it('takes over the list of another reader', () => {
    expect(feedsInOpml('<opml version="1.0"><body><outline text="News"><outline text="A &amp; B" xmlUrl="https://a.test/f"/><outline text="again" xmlUrl="https://a.test/f"/><outline xmlUrl="file:///etc/passwd"/></outline></body></opml>')).toEqual([{ url: 'https://a.test/f', title: 'A & B' }])
    expect(() => feedsInOpml('hello')).toThrow(/OPML/)
  })
})

describe('an article as XHTML', () => {
  const make = (html: string, title = 'T', pic: (s: string) => string | null = () => 'p1.png') => {
    const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`)
    const a = toXhtml(document.body as unknown as Element, 'https://x.test/a/', title, pic).xhtml
    // (well formed: every tag closed)
    expect(new DOMParser().parseFromString(`<div>${a}</div>`, 'text/xml').documentElement).toBeTruthy()
    return a
  }
  it('keeps the writing and nothing that runs', () => {
    expect(make('<h1>T</h1><div>Loose <b onclick="x()">words</b><br><p>One <a href="b" target=_blank>two</a> <a href="javascript:x">three</a></p></div><script>bad()</script><iframe src="//e"></iframe>')).toBe(
      '<p>Loose <strong>words</strong></p><p>One <a href="https://x.test/a/b">two</a> three</p>',
    )
  })
  it('lists, tables, pictures', () => {
    expect(make('<ul>\n<li>a</li><li><p>b</p></li></ul>')).toBe('<ul><li>a</li><li><p>b</p></li></ul>')
    expect(make('<table><tr><td>1</td><td></td></tr></table>')).toBe('<table><tr><td>1</td><td></td></tr></table>')
    const asked: string[] = []
    const a = make('<figure><img srcset="s.jpg 300w, m.jpg 1200w, l.jpg 4000w" alt="A &quot;b&quot;"><figcaption>C</figcaption></figure><img src="t.gif" width="1">', 'T', (s) => (asked.push(s), 'p.jpg'))
    expect(a).toBe('<figure><img src="p.jpg" alt="A &quot;b&quot;"/><figcaption>C</figcaption></figure>')
    expect(asked).toEqual(['https://x.test/a/m.jpg'])
  })
  it('leaves out what a site puts around an article, not what’s in it', () => {
    const { document } = parseHTML(`<!doctype html><html><body><ul><li><a href="/a">Archive</a></li><li><a href="/b">About us</a></li></ul><p>by Ann</p><h2>The “T” story!</h2><p>${'Real words here. '.repeat(10)}</p><ul><li><a href="/x">A list of links in the middle</a></li></ul><p>${'More of the story. '.repeat(10)}</p><p>The end.</p><h3>Topics</h3><ul><li><a href="/y">India</a></li></ul></body></html>`)
    const a = toXhtml(document.body as unknown as Element, 'https://x.test/', 'The "T" Story', () => null, true).xhtml
    expect(a).not.toMatch(/Archive|by Ann|story!|Topics|India/)
    expect(a).toMatch(/^<p>Real.*in the middle.*More.*The end\.<\/p>$/s)
  })
  it('a link around paragraphs, a stray list item, and very deep nesting', () => {
    expect(make('<a href="x"><p>one</p><p>two</p></a><li>stray</li>')).toBe('<p>one</p><p>two</p><p>stray</p>')
    expect(() => make('<div>'.repeat(3000) + 'deep')).not.toThrow()
  })
})

describe('pages and addresses made to do harm', () => {
  it('a page of line breaks or comments doesn’t hold up the server', () => {
    const { document } = parseHTML(`<!doctype html><html><body><p>a${'<br>'.repeat(60_000)}b</p></body></html>`)
    const t = Date.now()
    expect(toXhtml(document.body as unknown as Element, 'https://x.test/', 'T', () => null).length).toBe(2)
    const many = parseHTML(`<!doctype html><html><body><article><p>${'Words. '.repeat(100)}</p>${`<div class="comment"><p>${'I think so too. '.repeat(30)}</p></div>`.repeat(3000)}</article></body></html>`).document as unknown as Document
    const main = findMain(many)
    removeNoise(main)
    expect(main.textContent).toContain('Words.')
    expect(Date.now() - t).toBeLessThan(8000)
  })
  it('your own network in every way of writing it', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::7f00:1', '64:ff9b::7f00:1', '::ffff:c0a8:101', 'fd00::1']) expect(isPrivateIp(ip), ip).toBe(true)
    for (const ip of ['8.8.8.8', '::ffff:808:808', '2606:4700::1111', '64:ff9b::808:808']) expect(isPrivateIp(ip), ip).toBe(false)
  })
})
