/*
 * Nodaro Clipper – the shared part (popup, options and background use it).
 *
 * A clip goes through the server's own web import (the "web-import" job,
 * apps/server/src/webImport.ts): the page's HTML as the browser has it comes
 * along as the job's file, so a page behind a sign-in comes across as you
 * see it, and a selection comes across as just that part.
 * "Add to my newspaper" sends only the address, for the next paper.
 */
/* global chrome, browser */
var ext = typeof browser !== 'undefined' ? browser : chrome

var Nodaro = (function () {
  const defaults = { server: '', key: '', folderId: '', tidy: false }

  async function settings() {
    return Object.assign({}, defaults, await ext.storage.local.get(Object.keys(defaults)))
  }
  async function save(values) {
    await ext.storage.local.set(values)
  }

  /**
   * Downloaded from Nodaro's Settings › Browser clipper, the extension comes
   * with a config.json holding the server's address and its own key: take it
   * the first time, so there's nothing to set up. Returns the settings.
   */
  async function fromConfig() {
    const s = await settings()
    if (s.server && s.key) return s
    try {
      const r = await fetch(ext.runtime.getURL('config.json'))
      if (!r.ok) return s
      const c = await r.json()
      if (c && typeof c.server === 'string' && typeof c.key === 'string' && c.key) {
        await save({ server: cleanServer(c.server), key: c.key.trim() })
        return settings()
      }
    } catch (e) {
      /* no config.json: set up by hand */
    }
    return s
  }

  /**
   * A setup link from Nodaro (Settings › Devices › Add a device: "Copy web
   * link"), https://notes.example.com/#connect=<base64url {u, t}>, pasted
   * instead of a key. Returns { server, key } or null.
   */
  function parseSetupLink(text) {
    const m = /#connect=([A-Za-z0-9_-]+)/.exec(String(text || '').trim())
    if (!m) return null
    try {
      const j = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))
      return j && typeof j.u === 'string' && typeof j.t === 'string' && /^https?:\/\//.test(j.u) ? { server: cleanServer(j.u), key: j.t } : null
    } catch (e) {
      return null
    }
  }

  /** https://notes.example.com – no slash at the end; http:// for a server on your network */
  function cleanServer(s) {
    s = String(s || '').trim().replace(/\/+$/, '')
    if (s && !/^https?:\/\//i.test(s)) s = 'https://' + s
    return s
  }

  async function call(method, path, body, s) {
    s = s || (await settings())
    if (!s.server || !s.key) throw new Error('Set up the clipper first: your server’s address and a device key.')
    let r
    try {
      r = await fetch(s.server + path, {
        method,
        headers: Object.assign({ Authorization: 'Bearer ' + s.key }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch (e) {
      throw new Error('Couldn’t reach ' + s.server + ' – is the address right, and is the server on?')
    }
    if (r.status === 401) throw new Error('The server didn’t accept that key. Make a new one in Nodaro: Settings › Sync & devices › Devices.')
    const text = await r.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch (e) {
      /* not JSON */
    }
    if (!r.ok) throw new Error((data && data.error) || 'The server said ' + r.status + '.')
    return data
  }

  /** the folders, as "Parent › Child", in the app's order */
  async function folders(s) {
    const { folders } = await call('GET', '/api/folders', null, s)
    const byId = new Map(folders.map((f) => [f.id, f]))
    const path = (f) => {
      const names = []
      const seen = new Set()
      for (let cur = f; cur && !seen.has(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : null) {
        seen.add(cur.id)
        names.unshift(cur.name || 'Untitled')
      }
      return names.join(' › ')
    }
    return folders.map((f) => ({ id: f.id, label: path(f) })).sort((a, b) => a.label.localeCompare(b.label))
  }

  /**
   * Runs in the page: its address, title, whether something is selected, and
   * the HTML to save (the selection's, or the whole page's).
   */
  function grab(want) {
    const sel = window.getSelection()
    const hasSelection = Boolean(sel && !sel.isCollapsed && sel.toString().trim())
    const out = { url: location.href, title: document.title, hasSelection }
    if (want === 'info') return out
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
    if (want === 'selection' && hasSelection) {
      const box = document.createElement('div')
      for (let i = 0; i < sel.rangeCount; i++) {
        const range = sel.getRangeAt(i)
        // a selection inside one list item or table cell: keep what it sits in, so it reads right
        let frag = range.cloneContents()
        const holder = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement
        if (holder && /^(UL|OL|TABLE|TBODY|THEAD|TR|PRE)$/.test(holder.tagName)) {
          const shell = holder.cloneNode(false)
          shell.appendChild(frag)
          frag = shell
        }
        box.appendChild(frag)
      }
      // addresses made whole (the server reads them against the page's address too, but srcset and lazy pictures need it here)
      for (const el of box.querySelectorAll('[src],[href]')) {
        for (const a of ['src', 'href']) if (el.hasAttribute(a)) el.setAttribute(a, el[a] || el.getAttribute(a))
      }
      for (const img of box.querySelectorAll('img')) if (img.currentSrc) img.setAttribute('src', img.currentSrc)
      out.html = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(document.title) + '</title></head><body>' + box.innerHTML + '</body></html>'
      out.selection = true
      return out
    }
    // the whole page, as it is now (after scripts have filled it in); pictures at the size the browser chose
    const copy = document.documentElement.cloneNode(true)
    const live = document.images
    const copies = copy.querySelectorAll('img')
    if (copies.length === live.length) for (let i = 0; i < live.length; i++) if (live[i].currentSrc) copies[i].setAttribute('src', live[i].currentSrc)
    out.html = '<!doctype html>' + copy.outerHTML
    out.selection = false
    return out
  }

  async function inTab(tabId, want) {
    const [res] = await ext.scripting.executeScript({ target: { tabId }, func: grab, args: [want] })
    if (!res || !res.result) throw new Error('Couldn’t read this page.')
    return res.result
  }

  /** UTF-8 text → base64, in pieces (a big page would overflow one call) */
  function base64(text) {
    const bytes = new TextEncoder().encode(text)
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    return btoa(bin)
  }

  /**
   * Save a tab: 'page', 'selection' (the page if nothing is selected), or
   * 'link' (an address only: the server fetches it). Returns the job.
   */
  async function clip(tab, what, linkUrl) {
    const s = await settings()
    if (!/^https?:/i.test(linkUrl || tab.url || '')) throw new Error('Only web pages (http:// or https://) can be saved.')
    const input = { follow: false, maxPages: 1, folderId: s.folderId || null, tidy: Boolean(s.tidy) }
    let title
    let file
    if (what === 'link') {
      input.url = linkUrl
      title = linkUrl.replace(/^https?:\/\//, '')
    } else {
      const got = await inTab(tab.id, what)
      input.url = got.url
      input.clip = got.selection ? 'selection' : 'page'
      title = (got.selection ? 'Selection: ' : '') + (got.title || got.url.replace(/^https?:\/\//, ''))
      file = base64(got.html)
    }
    const { job } = await call('POST', '/api/jobs', { kind: 'web-import', title: title.slice(0, 120), input, file }, s)
    return job
  }

  /** Keep a page's address for the next newspaper (the server fetches the page then). Returns what to say. */
  async function toNewspaper(url, title) {
    if (!/^https?:/i.test(url || '')) throw new Error('Only web pages (http:// or https://) can be saved.')
    const paper = await call('POST', '/api/newspaper/pages', { url, title: title || '' })
    return 'It’ll be in the next “' + paper.name + '”.' + (paper.enabled ? '' : ' Make one in Nodaro: Settings › Sharing & backups › Newspaper.')
  }

  /** wait for the job to finish (the server answers at least every 25 s) */
  async function finished(jobId, tries) {
    for (let i = 0; i < (tries || 6); i++) {
      const { job } = await call('GET', '/api/jobs/' + jobId + '/wait')
      if (job && ['done', 'failed', 'cancelled'].includes(job.status)) return job
    }
    return null
  }

  /** the note in the web app */
  function noteUrl(server, noteId) {
    return server + '/#note=' + noteId
  }

  return { settings, save, fromConfig, parseSetupLink, cleanServer, call, folders, inTab, clip, toNewspaper, finished, noteUrl }
})()

if (typeof self !== 'undefined') self.Nodaro = Nodaro
