import { describe, expect, it } from 'vitest'
import {
  boxesOfWords,
  findWordBoxes,
  inkWords,
  linesAround,
  parsePictureWords,
  rangeOfStrokes,
  sentenceAround,
  strokeNear,
  strokesOfWords,
  textOfWords,
  transcriptLines,
  wordAt,
  wordNear,
  wordsInInk,
  type Stroke,
} from '../src'

let n = 0
/** A handwritten word: one zig-zag stroke per letter, 50 tall, letters 30 apart. */
function word(x: number, y: number, letters: number, step = 30): Stroke[] {
  return Array.from({ length: letters }, (_, i) => ({
    id: `s${n++}`,
    tool: 'pen' as const,
    color: '#000',
    size: 3,
    pts: [x + i * step, y + 50, 0.5, x + i * step + 10, y, 0.5, x + i * step + 20, y + 50, 0.5],
  }))
}

describe('locating words', () => {
  // "Monday plan" / "- order bins"
  const strokes = [...word(40, 40, 6), ...word(260, 40, 4), ...word(80, 160, 5), ...word(260, 160, 4)]
  const transcript = 'Monday plan\n\n- order bins'

  it('reads transcript lines without Markdown marks', () => {
    expect(transcriptLines(transcript)).toEqual(['Monday plan', 'order bins'])
    expect(transcriptLines('  - [x] **done** thing')).toEqual(['done thing'])
  })

  it('finds a word in the ink it was written with', () => {
    const lines = wordsInInk(strokes, transcript)
    const [plan] = findWordBoxes(lines, 'plan')
    expect(plan.x).toBe(260)
    expect(plan.y).toBe(40)
    expect(plan.w).toBe(110) // 4 letters
    const [bins] = findWordBoxes(lines, 'BINS')
    expect([bins.x, bins.y]).toEqual([260, 160])
  })

  it('highlights part of a word, and phrases across words', () => {
    const lines = wordsInInk(strokes, transcript)
    const [mon] = findWordBoxes(lines, 'mon')
    expect(mon.x).toBe(40)
    expect(mon.w).toBeCloseTo(170 / 2) // half of "Monday"
    const [phrase] = findWordBoxes(lines, 'monday plan')
    expect(phrase.x).toBe(40)
    expect(phrase.x + phrase.w).toBe(370)
    expect(findWordBoxes(lines, 'nothing')).toEqual([])
  })

  it('still places words when the recogniser joined the lines', () => {
    const lines = wordsInInk(strokes, 'Monday plan order bins')
    const [order] = findWordBoxes(lines, 'order')
    expect([order.x, order.y]).toEqual([80, 160])
  })

  it('reads picture word boxes', () => {
    const lines = parsePictureWords(JSON.stringify({ v: 1, lines: [[{ t: 'Bumper', x: 0.1, y: 0.2, w: 0.3, h: 0.05 }, { t: 'kit', x: 0.45, y: 0.2, w: 0.1, h: 0.05 }]] }))!
    expect(findWordBoxes(lines, 'kit')).toEqual([{ x: 0.45, y: 0.2, w: 0.1, h: 0.05 }])
    expect(parsePictureWords('nope')).toBeNull()
  })

  it('finds the word at a point', () => {
    const list = inkWords(strokes, transcript)
    expect(list.map((w) => [w.text, w.line, w.exact])).toEqual([['Monday', 0, true], ['plan', 0, true], ['order', 1, true], ['bins', 1, true]])
    const at = (x: number, y: number) => list[wordAt(list, x, y, 10)]?.text
    expect(at(300, 60)).toBe('plan')
    expect(list[1].strokes).toEqual(strokes.slice(6, 10))
    expect(at(300, 190)).toBe('bins')
    // beside a word, within reach; and where there is no ink
    expect(at(378, 60)).toBe('plan')
    expect(at(700, 60)).toBeUndefined()
  })

  it('keeps words whole that have not been read, also with letters far apart', () => {
    const unread = inkWords(strokes, null)
    expect(unread.map((w) => [w.text, w.strokes.length])).toEqual([[null, 6], [null, 4], [null, 5], [null, 4]])
    // letters half a letter apart (25), words 70 apart
    const airy = [...word(40, 40, 5, 45), ...word(310, 40, 4, 45), ...word(40, 160, 3, 45), ...word(220, 160, 6, 45)]
    expect(inkWords(airy, null).map((w) => w.strokes.length)).toEqual([5, 4, 3, 6])
    // one airy word on its own, and joined-up words of a stroke each
    expect(inkWords(word(40, 40, 6, 45), null)).toHaveLength(1)
    const joined = [40, 260, 480].map((x): Stroke => ({ id: `j${x}`, tool: 'pen', color: '#000', size: 3, pts: [x, 90, 0.5, x + 100, 40, 0.5, x + 190, 90, 0.5] }))
    expect(inkWords(joined, null)).toHaveLength(3)
  })

  it('keeps words whole when a list item runs on over two lines', () => {
    // one line of text, two of ink
    const list = inkWords(strokes, 'Monday plan order bins')
    expect(list.map((w) => [w.text, w.strokes.length, w.exact])).toEqual([['Monday', 6, false], ['plan', 4, false], ['order', 5, false], ['bins', 4, false]])
    expect(list.map((w) => w.runsOn)).toEqual([false, false, true, true])
  })

  it('does not cut a word up when the text has too many words, or its lines are off', () => {
    const one = word(40, 40, 8)
    expect(inkWords(one, 'some thin g').map((w) => [w.text, w.strokes.length])).toEqual([['some thin g', 8]])
    // more lines of text than of ink
    expect(inkWords(strokes, 'Monday\nplan\norder bins').map((w) => [w.text, w.strokes.length])).toEqual([['Monday', 6], ['plan', 4], ['order', 5], ['bins', 4]])
  })

  it('does not take long over dense shading', () => {
    const shading = Array.from({ length: 3000 }, (_, i): Stroke => ({ id: `h${i}`, tool: 'pen', color: '#000', size: 3, pts: [i * 0.3, 90, 0.5, i * 0.3 + 10, 40, 0.5] }))
    const start = Date.now()
    inkWords(shading, 'just a few words')
    expect(Date.now() - start).toBeLessThan(1500)
  })

  it('cuts at the space rather than at a wide gap inside a word', () => {
    // "mo nday plan": a gap inside the first word a little wider than the one between the words
    const ink = [...word(40, 40, 2), ...word(135, 40, 4), ...word(278, 40, 4)]
    expect(inkWords(ink, 'Monday plan').map((w) => w.strokes.length)).toEqual([6, 4])
  })

  it('selects several words, a line and a sentence', () => {
    // three lines running on: "One two. Three" / "four five six" / "end. Next one"
    const ink = [
      ...word(40, 40, 3), ...word(180, 40, 4), ...word(350, 40, 5),
      ...word(40, 140, 4), ...word(210, 140, 4), ...word(380, 140, 4),
      ...word(40, 240, 4), ...word(210, 240, 4),
    ]
    const list = inkWords(ink, 'One two. Three\nfour five sixx\nend. Next')
    expect(list.map((w) => w.text)).toEqual(['One', 'two.', 'Three', 'four', 'five', 'sixx', 'end.', 'Next'])
    expect(linesAround(list, [4, 4])).toEqual([3, 5])
    expect(sentenceAround(list, [4, 4])).toEqual([2, 6])
    expect(sentenceAround(list, [0, 0])).toEqual([0, 1])
    expect(textOfWords(list, [2, 6])).toBe('Three four five sixx end.')
    expect(strokesOfWords(list, [0, 1])).toHaveLength(7)
    // dragged past the end of a line, between lines, and below everything
    expect(wordNear(list, 900, 160)).toBe(5)
    expect(wordNear(list, 60, 225)).toBe(6)
    expect(wordNear(list, 250, 900)).toBe(7)
    expect(wordNear([], 0, 0)).toBe(-1)
  })

  it('finds selected words again once the text is there, and marks them line by line', () => {
    const before = inkWords(strokes, null)
    const list = inkWords(strokes, transcript)
    expect(rangeOfStrokes(list, strokesOfWords(before, [1, 2]))).toEqual([1, 2])
    expect(rangeOfStrokes(list, [])).toBeNull()
    expect(boxesOfWords(list, [0, 2])).toEqual([
      { x: 40, y: 40, w: 330, h: 50 },
      { x: 80, y: 160, w: 140, h: 50 },
    ])
  })

  it('takes a bullet along with its whole line, not with a word of it', () => {
    const dash: Stroke = { id: 'dash', tool: 'pen', color: '#000', size: 3, pts: [30, 185, 0.5, 55, 185, 0.5] }
    const list = inkWords([...strokes, dash], transcript)
    expect(strokesOfWords(list, [2, 3])).toHaveLength(10)
    expect(strokesOfWords(list, [2, 2])).toHaveLength(5)
    expect(strokesOfWords(list, [1, 2])).toHaveLength(9)
    expect(textOfWords(list, [0, 3])).toBe('Monday plan\norder bins')
  })

  it('leaves a sketch beside the writing out of the words', () => {
    const box: Stroke = { id: 'box', tool: 'pen', color: '#000', size: 3, pts: [500, 300, 0.5, 900, 300, 0.5, 900, 700, 0.5, 500, 700, 0.5, 500, 300, 0.5] }
    const list = inkWords([...strokes, box], transcript)
    expect(list).toHaveLength(4)
    expect(wordAt(list, 900, 500, 10)).toBe(-1)
    expect(strokeNear([...strokes, box], 900, 500, 10)).toBe(box)
  })
})
