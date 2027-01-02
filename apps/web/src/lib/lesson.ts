import { Capacitor } from '@capacitor/core'
import { viewKind } from './fileViewer'

/**
 * Lessons and games in a note (editor/LessonBox.tsx)
 * ==================================================
 *
 * A file block with a web page in it and the attribute `play`: one HTML file with all it needs inside, started by a tap.
 * It may come from a stranger (a package), so it's shut in two frames, and nothing of it has an address:
 *
 *   - The outer one is this page below, all ours: its policy allows nothing from any address. What's in it takes that
 *     policy over, and can't leave for a website either (`frame-src`: a policy can't stop a page going elsewhere, only
 *     the page around it can). That's why there are two.
 *   - The inner one is the lesson. Both are sandboxed with scripts only, never allow-same-origin: that would hand it
 *     the app's storage, and with it your notes and key. So it's an origin of its own, apart from every other.
 *
 * The page is handed over as text, not fetched: it works offline and in encrypted folders, and the server is told nothing.
 * No policy stops WebRTC (a call straight to another computer) in today's browsers: it's taken out of the page, which a
 * determined page can get round. All it could send is what was done in the lesson itself. `webrtc` is for when they do.
 *
 * In the iOS app a frame could also call native code, whatever its sandbox: the app refuses that, and says so (canRunLessons).
 */
export const LESSON_SANDBOX = 'allow-scripts'
export const MAX_LESSON = 25 * 1024 * 1024
/** said by the lesson's frame once it runs */
export const LESSON_READY = 'nodaro-lesson:ready'
/** said when Escape is pressed in it, and it has no use for that itself */
export const LESSON_ESCAPE = 'nodaro-lesson:escape'

/** An iOS app from before native code was shut to frames (SceneDelegate.swift, keepFramesOut) plays none. */
export const canRunLessons = () => !Capacitor.isNativePlatform() || (window as { nodaroFramesShut?: unknown }).nodaroFramesShut === true

const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' data: blob:",
  "style-src 'unsafe-inline' data: blob:",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data: blob:',
  'worker-src data: blob:',
  'connect-src data: blob:',
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "webrtc 'block'",
].join('; ')

/** A page that can be played: HTML, by its type or name. */
export const isLessonFile = (name: string, mime: string) => viewKind(name, mime) === 'page'

/** Runs before the lesson's own scripts: no WebRTC, and storage that lasts as long as the page (asking for it throws here, which stops many games). */
const FIRST = `(function () {
  ;['RTCPeerConnection', 'webkitRTCPeerConnection'].forEach(function (n) { try { Object.defineProperty(window, n, { value: undefined }) } catch (e) {} })
  ;['localStorage', 'sessionStorage'].forEach(function (name) {
    try { window[name].length } catch (e) {
      var kept = new Map()
      Object.defineProperty(window, name, { configurable: true, value: {
        getItem: function (k) { return kept.has(String(k)) ? kept.get(String(k)) : null },
        setItem: function (k, v) { kept.set(String(k), String(v)) },
        removeItem: function (k) { kept.delete(String(k)) },
        clear: function () { kept.clear() },
        key: function (i) { return Array.from(kept.keys())[i] || null },
        get length() { return kept.size }
      } })
    }
  })
  try { document.cookie } catch (e) { Object.defineProperty(document, 'cookie', { configurable: true, get: function () { return '' }, set: function () {} }) }
  if (document.currentScript) document.currentScript.remove()
  var app = parent.parent
  addEventListener('keydown', function (e) { if (e.key === 'Escape' && !e.defaultPrevented) app.postMessage('${LESSON_ESCAPE}', '*') })
  app.postMessage('${LESSON_READY}', '*')
})()`

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** What the frame in the note shows (its srcdoc): the closed room, with the lesson in it. */
export function lessonPage(html: string): string {
  // after the doctype: a script before it would change how the page is drawn
  const at = /^\uFEFF?(?:\s|<!--[\s\S]*?-->)*(?:<!doctype[^>]*>)?/i.exec(html)![0].length
  const lesson = `${html.slice(0, at)}<script>${FIRST}</script>${html.slice(at)}`
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta http-equiv="x-dns-prefetch-control" content="off"><style>html,body,iframe{display:block;margin:0;border:0;width:100%;height:100%;overflow:hidden}</style></head><body><iframe title="Lesson" sandbox="${LESSON_SANDBOX}" srcdoc="${attr(lesson)}"></iframe></body></html>`
}
