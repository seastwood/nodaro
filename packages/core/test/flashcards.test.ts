import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { clozeWords, clozeCard, cardSource, answer, BOX_DAYS, cardFromAnki, cardImages, cardsFromAi, cardsToTsv, extractNote, getContent, noteToMarkdown, parseCards, readCards, mergeCards, resetCards } from '../src'

const pairs = (text: string) => parseCards(text).map((c) => [c.front, c.back])

describe('parseCards', () => {
  it('reads Anki plain-text exports', () => {
    expect(pairs('#separator:tab\n#html:true\nHund\tdog\n<b>Katze</b>\tcat<br>feline\n')).toEqual([
      ['Hund', 'dog'],
      ['Katze', 'cat\nfeline'],
    ])
  })
  it('keeps every field of an Anki note, and skips its guid/notetype/deck/tags columns', () => {
    const text = '#separator:tab\n#html:true\n#guid column:1\n#notetype column:2\n#deck column:3\n#tags column:7\nab12\tBasic\tGreek gods\tAres (4)\tIs the god / goddess of...\t"War<br><img src=""ares.jpg"">"\tmyth\n'
    expect(pairs(text)).toEqual([['Ares (4)', 'Is the god / goddess of...\n\nWar\n[picture: ares.jpg]']])
  })
  it('keeps blank lines inside a quoted Anki field', () => {
    expect(pairs('#separator:tab\n#html:false\nfront\t"line one\n\nline two"\n')).toEqual([['front', 'line one\n\nline two']])
  })
  it('turns Anki cloze notes into a gap and its answer', () => {
    expect(cardFromAnki(['The {{c1::Nile}} is in {{c2::Africa::continent}}', 'extra'])).toEqual({
      front: 'The […] is in [continent]',
      back: 'The Nile is in Africa\n\nextra',
      frontPics: [],
      backPics: [],
    })
  })
  it('collects Anki pictures per side', () => {
    expect(cardFromAnki(['<img src="a.png"> Ares', '<div>war</div><img src=\'b.jpg\'>[sound:x.mp3]'])).toEqual({ front: 'Ares', back: 'war', frontPics: ['a.png'], backPics: ['b.jpg'] })
  })
  it('reads Quizlet exports (tabs)', () => {
    expect(pairs('mitochondria\tpowerhouse of the cell\nribosome\tmakes proteins')).toEqual([
      ['mitochondria', 'powerhouse of the cell'],
      ['ribosome', 'makes proteins'],
    ])
  })
  it('reads CSV with a header and quotes', () => {
    expect(pairs('front,back\n"Paris, France",capital\nH2O,water')).toEqual([
      ['Paris, France', 'capital'],
      ['H2O', 'water'],
    ])
  })
  it('reads separators in lines', () => {
    expect(pairs('a :: b\nc | d\ne — f\ng - h\nTerm: meaning here')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e', 'f'],
      ['g', 'h'],
      ['Term', 'meaning here'],
    ])
  })
  it('reads Q/A', () => {
    expect(pairs('Q: What is 2+2?\nA: 4\n\nQ: Capital of Italy?\nA: Rome\nthe eternal city')).toEqual([
      ['What is 2+2?', '4'],
      ['Capital of Italy?', 'Rome\nthe eternal city'],
    ])
  })
  it('reads Markdown headings and nested lists', () => {
    expect(pairs('### Front one\nBack one\n### Front two\nBack two')).toEqual([
      ['Front one', 'Back one'],
      ['Front two', 'Back two'],
    ])
    expect(pairs('- Ohm\n  - unit of resistance\n- **Volt**: unit of potential')).toEqual([
      ['Ohm', 'unit of resistance'],
      ['Volt', 'unit of potential'],
    ])
  })
  it('round-trips through TSV', () => {
    const cards = parseCards('a\tline one\nb\t"say ""hi"""')
    expect(pairs(cardsToTsv(cards))).toEqual(pairs(cardsToTsv(parseCards(cardsToTsv(cards)))))
    expect(pairs(cardsToTsv([{ id: 'x', front: 'q', back: 'two\nlines' }]))).toEqual([['q', 'two\nlines']])
  })
})

describe('cardsFromAi', () => {
  it('reads JSON, fenced or bare', () => {
    expect(cardsFromAi('Here you go:\n```json\n[{"front":"a","back":"b"}]\n```').map((c) => c.front)).toEqual(['a'])
    expect(cardsFromAi('<think>hmm</think>{"cards":[{"question":"q","answer":"x"}]}').map((c) => c.back)).toEqual(['x'])
  })
  it('falls back to text forms', () => {
    expect(cardsFromAi('1. Sun :: a star\n2. Moon :: a satellite').length).toBe(2)
  })
})

describe('study', () => {
  it('moves cards up a box when right and back when wrong', () => {
    const now = new Date(2026, 0, 1, 20).getTime()
    const c = answer({ id: '1', front: 'a', back: 'b' }, true, now)
    expect(c.box).toBe(1)
    expect(c.due! - now).toBeLessThan(BOX_DAYS[1] * 86_400_000)
    expect(c.due!).toBeGreaterThan(now)
    expect(answer(c, false, now)).toMatchObject({ box: 0, due: now })
  })
  it('rates answers Again / Hard / Good / Easy', () => {
    const now = new Date(2026, 0, 1, 20).getTime()
    const c = { id: '1', front: 'a', back: 'b', box: 2 }
    expect(answer(c, 'again', now).box).toBe(0)
    expect(answer(c, 'hard', now).box).toBe(2)
    expect(answer(c, 'good', now).box).toBe(3)
    expect(answer(c, 'easy', now).box).toBe(4)
    expect(answer({ ...c, box: 0 }, 'hard', now).box).toBe(1)
    expect(answer({ ...c, box: 5 }, 'easy', now).box).toBe(5)
  })
  it('keeps pictures on cards', () => {
    const [c] = readCards('[{"id":"x","front":"","back":"b","frontImgs":["abcdefgh12","../bad"]}]')
    expect(c.frontImgs).toEqual(['abcdefgh12'])
    const r = mergeCards([c], [{ front: '', back: 'b', frontImgs: ['abcdefgh12'] }, { front: '', back: '', backImgs: ['zzzzzzzz99'] }])
    expect(r.added).toBe(1)
    expect(cardImages(r.cards)).toEqual(['abcdefgh12', 'zzzzzzzz99'])
    expect(resetCards([{ ...c, box: 3, due: 5 }])[0]).toEqual(c)
  })
  it('reads broken attributes safely', () => {
    expect(readCards('nope')).toEqual([])
    expect(readCards('[{"front":"a"},null,{"x":1}]').length).toBe(1)
  })
})

describe('a deck in a note', () => {
  const doc = () => {
    const d = new Y.Doc()
    const el = new Y.XmlElement('flashcards')
    el.setAttribute('deckId', 'deck1')
    el.setAttribute('title', 'German')
    el.setAttribute('cards', JSON.stringify([{ id: '1', front: 'Hund', back: 'dog' }]))
    getContent(d).insert(0, [el])
    return d
  }
  it('is Markdown that imports back as cards', () => {
    const md = noteToMarkdown(doc())
    expect(md).toContain('Flash cards: German')
    expect(pairs(md.split('\n').slice(1).join('\n'))).toEqual([['Hund', 'dog']])
  })
  it('is a marker when compiling', () => {
    expect(noteToMarkdown(doc(), { attachmentPlaceholder: (k, id) => `<${k}:${id}>` }).trim()).toBe('<flashcards:deck1>')
  })
  it('is found by search', () => {
    expect(extractNote(doc()).text).toContain('Hund dog')
  })
})

describe('mergeCards', () => {
  const deck = [{ id: 'a', front: 'What is GP?', back: 'Gracious Professionalism', box: 2 }]
  it('leaves out the same card however it is written', () => {
    const r = mergeCards(deck, [{ front: ' what is gp ', back: 'gracious professionalism.' }, { front: 'New', back: 'One' }])
    expect(r).toMatchObject({ added: 1, skipped: 1 })
    expect(r.cards.map((c) => c.front)).toEqual(['What is GP?', 'New'])
  })
  it('with sameFront, leaves out a question it already asks with another answer', () => {
    expect(mergeCards(deck, [{ front: 'What is GP', back: 'Respect and integrity' }], { sameFront: true }).added).toBe(0)
    expect(mergeCards(deck, [{ front: 'What is GP', back: 'Respect and integrity' }]).added).toBe(1)
  })
  it('keeps who made a card, through reading and starting over', () => {
    const r = mergeCards([], [{ front: 'Q', back: 'A', by: 'Ollama · qwen3:8b' }])
    const read = readCards(JSON.stringify(r.cards))
    expect(read[0].by).toBe('Ollama · qwen3:8b')
    expect(resetCards([{ ...read[0], box: 3 }])[0]).toMatchObject({ by: 'Ollama · qwen3:8b' })
    expect(resetCards([{ ...read[0], box: 3 }])[0].box).toBeUndefined()
  })
})

describe('cards with words left out', () => {
  const at = (text: string, ...words: string[]) => new Set(clozeWords(text).flatMap((w, i) => (words.includes(w) ? [i] : [])))
  it('has one gap for words next to each other, and keeps the punctuation round them', () => {
    const t = 'The keeper (Ada Writer) waved, then slept.'
    expect(clozeCard(t, at(t, '(Ada', 'Writer)', 'slept.'))).toEqual({ front: 'The keeper ([…]) waved, then […].', back: t })
  })
  it('keeps the lines, and needs a word', () => {
    expect(clozeCard('one\ntwo three', at('one\ntwo three', 'two'))?.front).toBe('one\n[…] three')
    expect(clozeCard('one two', new Set())).toBeNull()
  })
})

describe('where a card is from', () => {
  it('keeps a place in a book or a file, and drops anything else', () => {
    expect(cardSource({ noteId: 'note00000001', book: 'k', cfi: 'epubcfi(/6/2)', label: ' One ', x: 1 })).toEqual({ noteId: 'note00000001', book: 'k', cfi: 'epubcfi(/6/2)', label: 'One' })
    expect(cardSource({ noteId: 'note00000001', book: 'k', file: 'abcdefgh' })).toEqual({ noteId: 'note00000001', file: 'abcdefgh' })
    expect(cardSource({ noteId: '../x' })).toBeUndefined()
    expect(readCards([{ id: '1', front: 'a', back: 'b', src: 'x' }])[0].src).toBeUndefined()
  })
})
