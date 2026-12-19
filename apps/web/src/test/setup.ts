import { afterEach } from 'vitest'

// React's act() outside a test runner warns unless told it's in one
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// jsdom lacks these; the editor and a few components ask for them
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false }) as MediaQueryList
}
if (!document.elementFromPoint) document.elementFromPoint = () => null
const range = Range.prototype as Range & { getClientRects?: () => DOMRectList; getBoundingClientRect?: () => DOMRect }
range.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
range.getBoundingClientRect = () => new DOMRect()

afterEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
})
