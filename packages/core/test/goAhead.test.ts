import { describe, expect, it } from 'vitest'
import { isGoAhead } from '../src'

describe('isGoAhead', () => {
  it('reads a go-ahead', () => {
    for (const t of ['Yeah do it', 'Yeah do it. And i didn’t realize I needed to approve this…', 'ok', 'Yes please', 'go ahead', 'Sure, go for it!', 'lgtm', 'Let’s do it', 'do it but in red', 'yes.'])
      expect(isGoAhead(t), t).toBe(true)
  })
  it('leaves questions and other text alone', () => {
    for (const t of ['', 'Why would we?', 'yes, but how much work is it?', 'ok but what about phones', 'How does it work', 'Do it how?', 'sure thing, what does it cost?', 'not now'])
      expect(isGoAhead(t), t).toBe(false)
  })
})
