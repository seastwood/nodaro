import { describe, expect, it } from 'vitest'
import { cleanCommitMessage, plainCommitMessage } from '../src/ai'

describe('commit messages for the workspace Git tab', () => {
  it('tidies what a model writes', () => {
    expect(cleanCommitMessage('<think>hmm</think>\n```\nAdd a Write it button.\n```')).toBe('Add a Write it button')
    expect(cleanCommitMessage('Commit message: "Fix push on new branches"')).toBe('Fix push on new branches')
    expect(cleanCommitMessage('**Commit message:**\nAdd X\n\n\n- does a\n- does b\n')).toBe('Add X\n\n- does a\n- does b')
    expect(cleanCommitMessage('# Update docs')).toBe('Update docs')
  })

  it('lists the files when there is no AI', () => {
    const stat = ' apps/web/src/a.ts | 3 ++-\n b.txt             | 1 +\n 2 files changed, 3 insertions(+), 1 deletion(-)'
    expect(plainCommitMessage(stat)).toBe('Update a.ts and b.txt')
    expect(plainCommitMessage(' x | 1 +\n 1 file changed')).toBe('Update x')
    expect(plainCommitMessage(' a | 1 +\n b | 1 +\n c | 1 +\n d | 1 +\n e | 1 +\n')).toBe('Update a, b, c and 2 more files')
    expect(plainCommitMessage(' src/{old => new}/f.ts | 0\n')).toBe('Update f.ts')
  })
})
