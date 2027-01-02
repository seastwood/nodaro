import { Transform } from 'node:stream'

/**
 * The errors of a previewed page, told to the Preview tab
 * ======================================================
 *
 * The page is on another address than the app, so the app can't see its errors. A page shown in the app's frame
 * gets one line added: a script from the preview address itself that posts them to the frame's parent. What it posts
 * is the page's word (any script there can post the same), so the app takes it as untrusted text (PreviewTab.tsx).
 * The page's own rules (Content-Security-Policy) stay: one that doesn't allow the script just isn't heard.
 */

export const ERRORS_PATH = '/__nodaro/errors.js'
/** said by the script (PreviewTab.tsx): a page started, or had an error */
export const PAGE_MESSAGE = 'nodaro-preview:page'
export const ERROR_MESSAGE = 'nodaro-preview:error'
/**
 * A sandboxed page (previewServer.ts, PLAY) has no storage: asking for localStorage throws, which stops many games.
 * Each gets one that lasts as long as the page does.
 */
export const STORAGE_SCRIPT = `(function () {
  ;['localStorage', 'sessionStorage'].forEach(function (name) {
    try { window[name].length } catch (e) {
      var kept = new Map()
      var store = {
        getItem: function (k) { return kept.has(String(k)) ? kept.get(String(k)) : null },
        setItem: function (k, v) { kept.set(String(k), String(v)) },
        removeItem: function (k) { kept.delete(String(k)) },
        clear: function () { kept.clear() },
        key: function (i) { return Array.from(kept.keys())[i] ?? null },
        get length() { return kept.size }
      }
      Object.defineProperty(window, name, { configurable: true, value: store })
    }
  })
  // cookies throw too: none are kept
  try { document.cookie } catch (e) {
    Object.defineProperty(document, 'cookie', { configurable: true, get: function () { return '' }, set: function () {} })
  }
})();
`

/** Only in the app's own frame: not in a window of its own, nor in a frame inside the page. */
export const ERRORS_SCRIPT = `(function () {
  // gone again before the page's own scripts look: some (React) expect the page just as their server wrote it
  if (document.currentScript) document.currentScript.remove()
  if (parent === window || parent !== top) return
  var to = parent, left = 50
  var say = function (type, text) { try { to.postMessage({ type: type, path: location.pathname.slice(0, 300), text: text }, '*') } catch (e) {} }
  var words = function (v) {
    try {
      if (v && typeof v === 'object' && typeof v.message === 'string') {
        var first = (v.name || 'Error') + ': ' + v.message, stack = typeof v.stack === 'string' ? v.stack : ''
        return stack.indexOf(v.message) >= 0 ? stack : first + (stack ? '\\n' + stack : '')
      }
      if (v && typeof v === 'object') return JSON.stringify(v) || String(v)
      return String(v)
    } catch (e) { return 'something that can\\u2019t be shown' }
  }
  var tell = function (text) { if (left-- > 0) say('${ERROR_MESSAGE}', String(text).slice(0, 2000)) }
  say('${PAGE_MESSAGE}', '')
  addEventListener('error', function (e) {
    var t = e.target
    if (t && t !== window && t.tagName) return tell('Couldn\\u2019t load ' + t.tagName.toLowerCase() + ': ' + String(t.currentSrc || t.src || t.href || '').slice(0, 500))
    tell(e.error ? words(e.error) : e.message + (e.filename ? '\\n    at ' + e.filename + ':' + e.lineno + ':' + e.colno : ''))
  }, true)
  addEventListener('unhandledrejection', function (e) { tell('Unhandled rejection: ' + words(e.reason)) })
  var log = console.error
  console.error = function () {
    try { tell('console.error: ' + Array.prototype.slice.call(arguments, 0, 10).map(words).join(' ')) } catch (e) {}
    return log.apply(console, arguments)
  }
})()
`

const GAP = String.raw`(?:\s|<!--[\s\S]*?-->|<\?[^>]*>)*`
const tag = (name: string) => String.raw`(?:<${name}(?=[\s>/])(?:[^>"']|"[^"]*"|'[^']*')*>)?`
/** what may stand before a page's first script. After the doctype: a script before it would change how the page is drawn. */
const START = new RegExp(`^(?:\\xef\\xbb\\xbf)?${GAP}(?:<!doctype[^>]*>)?${GAP}${tag('html')}${GAP}(${tag('head')})`, 'i')
/** the next thing is, or may still become, one of those */
const UNSURE = /^(?:<(?:[!?].*|h(?:t(?:m(?:l(?:[\s/].*)?)?)?|e(?:a(?:d(?:[\s/].*)?)?)?)?)?)?$/is
const LOOK = 16 * 1024

/** Where the script goes in a page's start (each character one byte). null: more of the page is needed to tell. */
export function scriptAt(html: string, all: boolean): number | null {
  const m = START.exec(html)!
  return m[1] || all || html.length >= LOOK || !UNSURE.test(html.slice(m[0].length)) ? m[0].length : null
}

/** Adds the script to a page on its way through; everything else stays as it is, byte for byte. */
export function withErrors(src = ERRORS_PATH): Transform {
  const TAG = `<script src="${src}"></script>`
  let start: Buffer | null = Buffer.alloc(0)
  const put = (b: Buffer, all: boolean): Buffer | null => {
    // (UTF-16: not for bytes put in between)
    if (!b.length || (b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) return b
    const at = scriptAt(b.subarray(0, LOOK).toString('latin1'), all)
    return at === null ? null : Buffer.concat([b.subarray(0, at), Buffer.from(TAG), b.subarray(at)])
  }
  return new Transform({
    transform(chunk: Buffer, _enc, done) {
      if (!start) return done(null, chunk)
      start = Buffer.concat([start, chunk])
      const out = put(start, false)
      if (!out) return done()
      start = null
      done(null, out)
    },
    flush(done) {
      const out = start?.length ? put(start, true) : null
      done(null, out ?? undefined)
    },
  })
}

/** a script of the page's own folder, not yet asked for with CORS */
const OWN_SCRIPT = /<script(?=\s)(?![^>]*\scrossorigin\b)(?=[^>]*\ssrc\s*=\s*(?!["']?(?:[a-z][a-z0-9+.-]*:|\/\/))["']?[^\s"'>])/gi

/**
 * For a sandboxed page (PLAY): its own scripts are "another site's" to the browser, which then tells their errors
 * only as "Script error.". Asked for with CORS, they're told in full. Scripts from elsewhere are left as they are.
 */
export function withCors(): Transform {
  const all: Buffer[] = []
  return new Transform({
    transform(chunk: Buffer, _enc, done) {
      all.push(chunk)
      done()
    },
    flush(done) {
      // (latin1: every byte stays as it was)
      done(null, Buffer.from(Buffer.concat(all).toString('latin1').replace(OWN_SCRIPT, '<script crossorigin'), 'latin1'))
    },
  })
}

type Headers = Record<string, unknown>
/** Is this request for a page in a frame, also one that answers a form? (Browsers say so; a page's own fetch of some HTML is left alone.) */
export const framed = (method: string | undefined, headers: Headers) => (method === 'GET' || method === 'POST') && /^i?frame$/.test(String(headers['sec-fetch-dest'] ?? ''))
/** Is this answer a page the script can be put in? */
export const isPage = (status: number, h: Headers) =>
  status >= 200 && ![204, 205, 206, 304].includes(status) && /^text\/html\b(?!.*utf-?16)/i.test(String(h['content-type'] ?? '')) && /^(identity)?$/i.test(String(h['content-encoding'] ?? '')) && !/^\s*attachment/i.test(String(h['content-disposition'] ?? ''))
