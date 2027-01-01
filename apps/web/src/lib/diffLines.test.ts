import { describe, expect, it } from 'vitest'
import { parseDiff } from './diffLines'

describe('parseDiff', () => {
  it('numbers lines by the file each is in', () => {
    const [f] = parseDiff('diff --git a/src/a.ts b/src/a.ts\nindex 1..2 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -3,3 +3,4 @@ function x() {\n same\n--- gone\n+new\n++++ b/more\n end\n')
    expect(f).toMatchObject({ path: 'src/a.ts', how: 'changed', add: 2, del: 1 })
    expect(f.lines).toEqual([
      { kind: 'hunk', text: 'function x() {', line: null },
      { kind: 'same', text: 'same', line: 3 },
      { kind: 'del', text: '-- gone', line: 4 },
      { kind: 'add', text: 'new', line: 4 },
      { kind: 'add', text: '+++ b/more', line: 5 },
      { kind: 'same', text: 'end', line: 6 },
    ])
  })
  it('knows new, deleted, renamed and binary files, and unusual names', () => {
    const files = parseDiff(
      [
        'diff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+hi\n\\ No newline at end of file',
        'diff --git a/o.txt b/o.txt\ndeleted file mode 100644\n--- a/o.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-bye',
        'diff --git a/x.ts b/y.ts\nsimilarity index 100%\nrename from x.ts\nrename to y.ts',
        'diff --git a/p q.png b/p q.png\nBinary files a/p q.png and b/p q.png differ',
        'diff --git "a/\\303\\251.txt" "b/\\303\\251.txt"\n--- "a/\\303\\251.txt"\n+++ "b/\\303\\251.txt"\n@@ -1 +1 @@\n-a\n+b\n',
      ].join('\n'),
    )
    expect(files.map((f) => [f.path, f.how, f.binary, f.add, f.del])).toEqual([
      ['n.txt', 'added', false, 1, 0],
      ['o.txt', 'deleted', false, 0, 1],
      ['y.ts', 'renamed', false, 0, 0],
      ['p q.png', 'changed', true, 0, 0],
      ['é.txt', 'changed', false, 1, 1],
    ])
  })
})
