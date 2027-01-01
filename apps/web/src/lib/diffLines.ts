/** A `git show` diff as files and lines, for reading and commenting (components/ReviewChanges.tsx). */
export interface DiffLine {
  kind: 'add' | 'del' | 'same' | 'hunk'
  text: string
  /** its number in the file now, or (removed) in the file as it was; null: a hunk's heading */
  line: number | null
}
export interface DiffFile {
  path: string
  /** renamed: what it was called */
  from: string | null
  how: 'added' | 'deleted' | 'renamed' | 'changed'
  binary: boolean
  add: number
  del: number
  lines: DiffLine[]
}

/** "a/src/x.ts", or quoted with octal bytes when git finds the name unusual. */
function nameOf(raw: string): string {
  let s = raw.replace(/\t$/, '')
  if (s.startsWith('"') && s.endsWith('"')) {
    const bytes: number[] = []
    const enc = new TextEncoder()
    const esc: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\' }
    for (const m of s.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/gs)) bytes.push(...(m[1] ? [parseInt(m[1], 8)] : enc.encode(m[2] ? (esc[m[2]] ?? m[2]) : m[3])))
    s = new TextDecoder().decode(new Uint8Array(bytes))
  }
  return s
}
const bare = (raw: string) => nameOf(raw).replace(/^[ab]\//, '')

export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = []
  let f: DiffFile | null = null
  // lines left in the hunk, in the old and the new file: by these a removed "-- x" isn't taken for a heading
  let oldLeft = 0
  let newLeft = 0
  let oldAt = 0
  let newAt = 0
  for (const l of diff.split('\n')) {
    if (f && (oldLeft > 0 || newLeft > 0)) {
      const text = l.slice(1)
      if (l[0] === '+') (f.lines.push({ kind: 'add', text, line: newAt++ }), f.add++, newLeft--)
      else if (l[0] === '-') (f.lines.push({ kind: 'del', text, line: oldAt++ }), f.del++, oldLeft--)
      else if (l[0] === ' ' || l === '') {
        // (cut off: the end of the text isn't an empty line of the file)
        if (l === '') break
        f.lines.push({ kind: 'same', text, line: newAt++ })
        oldAt++
        oldLeft--
        newLeft--
      }
      continue
    }
    if (l.startsWith('diff --git ')) {
      // (a file without text changes has no ---/+++ lines: both names are the same then)
      const rest = l.slice(11)
      const half = rest.slice(0, (rest.length - 1) / 2)
      f = { path: bare(half), from: null, how: 'changed', binary: false, add: 0, del: 0, lines: [] }
      files.push(f)
      continue
    }
    if (!f) continue
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(l)
    if (h) {
      oldAt = Number(h[1])
      oldLeft = Number(h[2] ?? 1)
      newAt = Number(h[3])
      newLeft = Number(h[4] ?? 1)
      f.lines.push({ kind: 'hunk', text: h[5], line: null })
    } else if (l.startsWith('new file')) f.how = 'added'
    else if (l.startsWith('deleted file')) f.how = 'deleted'
    else if (l.startsWith('rename from ')) ((f.how = 'renamed'), (f.from = nameOf(l.slice(12))))
    else if (l.startsWith('rename to ')) f.path = nameOf(l.slice(10))
    else if (l.startsWith('Binary files ')) f.binary = true
    else if (l.startsWith('--- ') && l !== '--- /dev/null') f.path = bare(l.slice(4))
    else if (l.startsWith('+++ ') && l !== '+++ /dev/null') f.path = bare(l.slice(4))
  }
  return files
}
