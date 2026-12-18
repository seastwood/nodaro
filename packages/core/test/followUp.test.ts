import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { AI_ATTRS, followUpOf, readAiTask } from '../src'

const para = (text: string) => {
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [new Y.XmlText(text)])
  return p
}
const item = (lines: string[]) => {
  const doc = new Y.Doc()
  const i = new Y.XmlElement('taskItem')
  doc.getXmlFragment('content').insert(0, [i])
  i.setAttribute(AI_ATTRS.id, 'abc123')
  i.setAttribute(AI_ATTRS.status, 'ready')
  i.insert(0, lines.map(para))
  return i
}

describe('follow-ups in the same to-do', () => {
  it('is none on a fresh to-do', () => {
    expect(followUpOf(item(['Make it blue']))).toBeNull()
  })
  it('is the latest follow-up after the last result', () => {
    const el = item(['Make it blue', '✅ *Claude:* Done.', '💬 Follow-up: Now make it green too'])
    expect(followUpOf(el)).toBe('Now make it green too')
    expect(readAiTask(el)?.followUp).toBe('Now make it green too')
  })
  it('is cleared once the AI finishes it', () => {
    expect(followUpOf(item(['Make it blue', '✅ Done.', '💬 Follow-up: green', '✅ Green too.']))).toBeNull()
  })
})
