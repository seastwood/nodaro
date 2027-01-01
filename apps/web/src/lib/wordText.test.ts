import { describe, expect, it } from 'vitest'
import { bareWord, sentenceAround, wordAt } from './wordText'

describe('a word to save', () => {
  it('loses the punctuation round it', () => {
    expect([bareWord(' “ephemeral,” '), bareWord('l’étoile.'), bareWord('ad  hoc'), bareWord('—')]).toEqual(['ephemeral', 'l’étoile', 'ad hoc', ''])
  })
  it('keeps the vowel signs and accents at its end', () => {
    for (const w of ['हिन्दी', 'ที่', 'cafe\u0301']) expect(bareWord(`“${w}”`)).toBe(w)
  })
  it('is the one the cursor is in, or at the end of', () => {
    const t = 'The well-known ebb.'
    const word = (at: number) => { const w = wordAt(t, at); return w && t.slice(w.from, w.to) }
    expect([word(6), word(18), word(19)]).toEqual(['well-known', 'ebb', null])
  })
  it('comes with its sentence', () => {
    const t = 'First one. The ebb took the boat out. Last one.'
    const at = t.indexOf('ebb')
    expect(sentenceAround(t, at, at + 3)).toBe('The ebb took the boat out.')
  })
  it('comes with the words near it when the sentence is very long', () => {
    const t = `${'before '.repeat(100)}ebb ${'after '.repeat(100)}`
    const s = sentenceAround(t, 700, 703)
    expect(s.length).toBeLessThan(420)
    expect(s).toMatch(/^…before .* ebb after .*…$/)
  })
})
