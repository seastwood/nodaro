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

// Two siblings with one key only make React warn, and then it leaves stale copies on screen at every refresh (a card
// once showed a hundred times in the Automations panel). Any test that renders such a thing fails.
const twins: string[] = []
const report = console.error
console.error = (...args: unknown[]) => {
  if (String(args[0]).includes('two children with the same key')) twins.push(args.map(String).join(' ').slice(0, 300))
  report(...args)
}
afterEach(() => {
  if (twins.length) throw new Error(`Siblings share a React key: ${twins.splice(0).join('\n')}`)
})
