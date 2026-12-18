import { test, expect } from 'vitest'
import * as Y from 'yjs'
import { resultBlocks } from '../src/aiTaskWrite'

test('a question with a list keeps every line under the to-do', () => {
  const d = new Y.Doc()
  const f = d.getXmlFragment('c')
  f.push(resultBlocks('❓ I need two things to go on:\n1. The error text\n2. How you inserted it\n- [ ] a\n## Head'))
  expect(f.toString()).toBe(
    '<paragraph>❓ I need two things to go on:</paragraph><paragraph>1. The error text</paragraph><paragraph>2. How you inserted it</paragraph><paragraph>• a</paragraph><paragraph>Head</paragraph>',
  )
})

test('the link to a result note works when its title has a web address, * or # in it', () => {
  for (const title of [
    'Result: We have a new issue to resolve... Please fix it: https://github.com/seastwood/Nokcandu/issues/22',
    'Result: fix issue #22 in my_file_name and *.ts',
  ]) {
    const d = new Y.Doc()
    const f = d.getXmlFragment('c')
    f.push(resultBlocks('✅ *Claude:* done, see https://example.com/x', { id: 'n1', title }))
    const s = f.toString()
    expect(s).toContain('<notelink')
    expect(s).toContain('noteId="n1"')
    expect(s).not.toContain('[[')
  }
})
