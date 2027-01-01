import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { addQuestions, extractNote, getContent, marksFromAi, markOf, mergeQuestions, newTry, noteDecks, noteQuizzes, noteToMarkdown, questionsFromAi, quizFromCards, quizHtml, readQuestions, readTries, replaceFileIds, rightAnswers, saveMarks, scoreOf, writeTries, type QuizQuestion } from '../src'

const pick: QuizQuestion = { id: 'a', q: 'Capital of Spain?', choices: ['Madrid', 'Seville', 'Toledo'], right: [0] }
const both: QuizQuestion = { id: 'b', q: 'Which are even?', choices: ['2', '3', '4'], right: [0, 2] }
const words: QuizQuestion = { id: 'c', q: 'Minus five?', answer: '-5 / minus five' }

describe('marking', () => {
  it('marks choices, partly when some are missing', () => {
    expect(markOf(pick, ['Madrid'])).toBe(1)
    expect(markOf(pick, ['Toledo'])).toBe(0)
    expect(markOf(both, ['4', '2'])).toBe(1)
    expect(markOf(both, ['4'])).toBe(0.5)
    expect(markOf(both, ['4', '3'])).toBe(0)
  })
  it('tells choices apart that differ in a capital or a quote', () => {
    const q = { id: 'd', q: 'f prime?', choices: ['f', "f'", '1 Mb', '1 MB'], right: [1, 3] }
    expect(markOf(q, ['f'])).toBe(0)
    expect(markOf(q, ["f'", '1 MB'])).toBe(1)
    const made = questionsFromAi('[{"question":"Q","choices":["1 Mb","1 MB","1 KB"],"answer":"1 Mb"},{"question":"R","choices":["1 Mb","1 MB"],"answer":"1 mb"}]')
    expect(made.map(rightAnswers)).toEqual([['1 Mb']])
    expect(made[0].choices).toHaveLength(3)
  })
  it('knows the answer to the letter, and leaves other words to a reader', () => {
    expect(markOf(words, ['Minus five.'])).toBe(1)
    expect(markOf(words, ['-5'])).toBe(1)
    expect(markOf(words, ['5'])).toBeNull()
    expect(markOf(words, ['  '])).toBe(0)
  })
  it('adds up a try, of what is marked', () => {
    const t = newTry([pick, both, words], { a: ['Madrid'], b: ['2'], c: ['five below'] })
    expect(scoreOf(t)).toEqual({ points: 1.5, of: 3, waiting: 1, percent: 75 })
    expect(readTries(writeTries([t]))).toEqual([t])
  })
})

describe('from an AI', () => {
  it('finds the right choice by its words or its letter, and drops a question without one', () => {
    const made = questionsFromAi(`Here you go:
\`\`\`json
[{"question":"Q1","choices":["A) one","B) two","C) three"],"answer":"B"},
 {"question":"Q2","choices":["x","y"],"answer":"y","why":"since"},
 {"question":"Q3","choices":["x","y"],"answer":"z"},
 {"question":"Q4","answer":"in words"},
 {"question":"Q5","choices":["True","False"],"answer":"False"}]
\`\`\``)
    expect(made.map((q) => [q.q, rightAnswers(q)])).toEqual([['Q1', ['two']], ['Q2', ['y']], ['Q4', ['in words']], ['Q5', ['False']]])
    expect(made[1].why).toBe('since')
    expect(made[3].choices).toEqual(['True', 'False'])
    expect(questionsFromAi('Sorry, I can’t.')).toEqual([])
  })
  it('reads marks by number', () => {
    expect([...marksFromAi('{"marks":[{"n":1,"mark":"right"},{"n":2,"mark":"Partly","note":"Half."},{"n":3,"mark":"maybe"}]}')]).toEqual([[1, { mark: 1 }], [2, { mark: 0.5, note: 'Half.' }]])
  })
})

it('makes a quiz of cards, with other cards’ backs as the wrong choices', () => {
  const cards = ['dog', 'cat', 'cow', 'pig'].map((back, i) => ({ id: String(i), front: `front ${i}`, back }))
  for (const q of quizFromCards([...cards, { id: 'x', front: 'front 0', back: 'hound' }])) {
    expect(q.choices).toHaveLength(4)
    const i = Number(q.q.slice(-1))
    if (i === 0) expect(['dog', 'hound'].filter((c) => q.choices!.includes(c))).toHaveLength(1)
    else expect(rightAnswers(q)).toEqual([cards[i].back])
  }
  expect(quizFromCards(cards.slice(0, 2))[0].choices).toBeUndefined()
})

it('leaves out questions it has, and what’s broken', () => {
  expect(mergeQuestions([pick], [{ ...pick, id: 'z', q: 'capital of  spain?' }, { ...words, id: 'a' }])).toMatchObject({ added: 1, skipped: 1 })
  expect(new Set(mergeQuestions([pick], [{ ...words, id: 'a' }]).questions.map((q) => q.id)).size).toBe(2)
  expect(readQuestions('[1, {}, {"q":"ok","choices":["a","b"],"right":[7,1]}]')).toMatchObject([{ q: 'ok', right: [1] }])
  expect(readQuestions('nonsense')).toEqual([])
})

describe('in a note', () => {
  const file = { noteId: 'note00000001', file: 'fileold00001' }
  const make = () => {
    const doc = new Y.Doc()
    const r = addQuestions(doc, null, 'Spain', [pick, { ...words, src: file }])!
    return { doc, id: r.deckId }
  }
  it('is a flash card block that isn’t taken for a deck, found by its words', () => {
    const { doc, id } = make()
    expect((getContent(doc).get(0) as Y.XmlElement).nodeName).toBe('flashcards')
    expect(noteDecks(doc)).toEqual([])
    expect(noteQuizzes(doc)).toMatchObject([{ deckId: id, title: 'Spain', questions: [{ q: pick.q }, { q: words.q }] }])
    expect(JSON.stringify(extractNote(doc))).toContain('Capital of Spain? Madrid')
    expect(JSON.stringify(extractNote(doc))).not.toContain('minus five /')
    expect(JSON.stringify(extractNote(doc))).not.toContain('/ minus five')
    expect(noteToMarkdown(doc)).toContain('- Madrid ✓')
    expect(addQuestions(doc, 'gone', '', [both])).toBeNull()
    expect(addQuestions(doc, id, '', [pick, both])).toMatchObject({ added: 1, skipped: 1 })
  })
  it('keeps your own mark over an AI’s', () => {
    const { doc, id } = make()
    const t = newTry([pick, words], { c: ['five below'] })
    const el = getContent(doc).get(0) as Y.XmlElement
    el.setAttribute('tries', writeTries([t]))
    expect(saveMarks(doc, id, 'other', { c: { mark: 1 } }, 'AI')).toBe(false)
    expect(saveMarks(doc, id, t.id, { c: { mark: 1 } }, 'AI')).toBe(true)
    expect(saveMarks(doc, id, t.id, { c: { mark: 0 } }, 'AI')).toBe(true)
    expect(readTries(el.getAttribute('tries'))[0].answers.c).toMatchObject({ mark: 1, by: 'AI' })
  })
  it('follows a file that gets another id', () => {
    const { doc } = make()
    replaceFileIds(doc, new Map([['fileold00001', 'filenew00001']]))
    expect(noteQuizzes(doc)[0].questions[1].src?.file).toBe('filenew00001')
  })
})

it('is shown without its answers, unless they’re asked for', () => {
  const plain = quizHtml('<b>', [pick, { ...words, why: 'since' }])
  expect(plain).toContain('&lt;b&gt;')
  expect(plain).not.toMatch(/✓|minus five|since/)
  // nor the empty choices and unfinished questions
  expect(quizHtml('', [{ ...pick, choices: ['Madrid', 'Seville', '', ''] }, { id: 'n', q: 'Half a question' }]).match(/<li>/g)).toHaveLength(3)
  expect(quizHtml('', [pick, words], { key: true })).toMatch(/Madrid ✓[\s\S]*minus five/)
})
