// Before `cap sync ios`: the iOS app must not carry source maps (megabytes, and of no use there).
// `vite build --mode ios` writes none; this stops the sync if any slipped in, or if a chunk still
// points at one.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const dir = new URL('../dist/', import.meta.url).pathname
const bad = []
const walk = (d) => {
  for (const name of readdirSync(d)) {
    const p = join(d, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (name.endsWith('.map')) bad.push(p)
    else if (/\.(js|css)$/.test(name) && /sourceMappingURL=/.test(readFileSync(p, 'utf8'))) bad.push(p + ' (points at a source map)')
  }
}
walk(dir)
if (bad.length) {
  console.error('Source maps found in the iOS build:\n  ' + bad.join('\n  '))
  process.exit(1)
}
console.log('No source maps in the iOS build.')
