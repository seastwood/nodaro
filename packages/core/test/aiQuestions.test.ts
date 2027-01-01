import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { getContent, hasSuggestion, openPlanQuestions, questionLines, readChoice } from '../src'

const el = (name: string, ...kids: (Y.XmlElement | string)[]) => {
  const e = new Y.XmlElement(name)
  e.insert(0, kids.map((k) => (typeof k === 'string' ? new Y.XmlText(k) : k)))
  return e
}
const p = (t: string) => el('paragraph', t)

describe('questions an AI asks', () => {
  it('writes one question with its choices, or several numbered', () => {
    expect(questionLines('Which colour?', ['Red (suggested)', ' Blue ', ''])).toBe('Which colour?\n○ Red (suggested)\n○ Blue')
    expect(questionLines('Two things:', ['left out'], [{ question: 'Colour?', choices: ['Red'] }, { question: 'What\nname?', choices: [] }])).toBe('Two things:\n1. Colour?\n○ Red\n2. What name?')
    expect(questionLines('Why?', [])).toBe('Why?')
    // numbered lines that explain aren't taken for questions, and a request is
    expect(questionLines('Which way?\n1. Patch it\n2. Rewrite it', ['Patch'])).toBe('Which way?\n(1) Patch it\n(2) Rewrite it\n○ Patch')
    expect(questionLines('Two:', [], [{ question: 'Name it.', choices: [] }])).toBe('Two:\n1. Name it?')
  })
  it('reads a choice and a suggestion', () => {
    expect(readChoice('○ Red (Recommended)')).toEqual({ text: 'Red', suggested: true })
    expect(readChoice('Blue')).toEqual({ text: 'Blue', suggested: false })
    expect(hasSuggestion('How much? Suggestion: 50%.')).toBe(true)
    expect(hasSuggestion('Any suggestions?')).toBe(false)
  })
  it('counts the questions in a plan without an answer', () => {
    const doc = new Y.Doc()
    getContent(doc).insert(0, [
      el('heading', 'Plan · Thu'),
      el('bulletList', el('listItem', p('Not a question'))),
      el('heading', 'Questions for you'),
      p('The suggestions are used.'),
      el('bulletList', el('listItem', p('Red?'), el('bulletList', el('listItem', p('Yes')))), el('listItem', p('Blue?'), p('💬 Answer: no'))),
      el('heading', 'Changes along the way'),
      el('bulletList', el('listItem', p('Something'))),
    ])
    expect(openPlanQuestions(doc)).toBe(1)
    // renamed: the app draws no buttons in it, so it isn't counted
    getContent(doc).delete(0, 1)
    expect(openPlanQuestions(doc)).toBe(0)
  })
})
