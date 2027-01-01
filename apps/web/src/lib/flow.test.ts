import { describe, expect, it } from 'vitest'
import { lastingKeys, type Card } from './boardCards'
import { chainOf, flowOf, layoutFlow, stepsOf, type FlowEdge } from './flow'

const NOTE = 'note00000001'
const card = (id: string, after: string[] = [], more: Partial<Card> = {}): Card => ({
  noteId: NOTE, title: 'N', folder: [], i: 0, text: id, id, column: 'todo',
  ...(after.length ? { after: after.map((a) => ({ ref: a.includes(':') ? a : `${NOTE}:${a}`, text: a, done: false })) } : {}),
  ...more,
})
const flow = (cards: Card[], withDone = false) => flowOf(cards, lastingKeys(cards), withDone)
const edge = (from: string, to: string): FlowEdge => ({ from, to, done: false })
const sizes = { w: 200, h: 80, step: 60, gap: 16, down: false }

describe('flow', () => {
  it('links what comes after what, and keeps the rest apart', () => {
    const f = flow([card('a'), card('b', ['a']), card('c')])
    expect(f.edges).toEqual([{ from: `${NOTE}:a`, to: `${NOTE}:b`, done: false }])
    expect(f.nodes.map((n) => n.text)).toEqual(['a', 'b'])
    expect(f.loose.map((n) => n.text)).toEqual(['c'])
  })

  it('shows what a to-do waits for in another note, without the words of a locked one', () => {
    const f = flow([{ ...card('b'), after: [{ ref: 'other0000001:x', text: '', done: false }] }])
    expect(f.nodes.find((n) => !n.card)).toEqual({ key: 'other0000001:x', card: null, text: '' })
  })

  it('leaves finished ones out until asked, but not one that was dropped while others wait for it', () => {
    const cards = [card('a', [], { column: 'done' }), { ...card('b'), after: [{ ref: `${NOTE}:a`, text: 'a', done: true }] }]
    expect(flow(cards)).toMatchObject({ nodes: [], loose: [{ text: 'b' }] })
    expect(flow(cards, true).edges).toHaveLength(1)
    expect(flow([card('a', [], { column: 'done', stuck: 'dropped' }), card('b', ['a'])]).nodes).toHaveLength(2)
  })

  it('draws what was made from a to-do or a note, once, as another kind of line', () => {
    const from = (ref: string, more = {}) => ({ from: { ref, text: 'src', done: false, ...more } })
    const f = flow([card('a'), card('b', [], from(`${NOTE}:a`)), card('c', ['a'], from(`${NOTE}:a`)), card('d', [], from('plan00000001', { note: true }))])
    expect(f.edges).toEqual([
      { from: `${NOTE}:a`, to: `${NOTE}:c`, done: false },
      { from: `${NOTE}:a`, to: `${NOTE}:b`, done: false, made: true },
      { from: 'plan00000001', to: `${NOTE}:d`, done: false, made: true },
    ])
    expect(f.nodes.find((n) => n.key === 'plan00000001')).toMatchObject({ card: null, text: 'src', note: true })
    // found while doing b, and b now waits for it: it still comes before b
    const back = flow([card('b', ['a']), card('a', [], from(`${NOTE}:b`))])
    expect(back.edges).toEqual([{ from: `${NOTE}:a`, to: `${NOTE}:b`, done: false }])
    // one that's finished isn't there until asked
    expect(flow([card('b', [], from('other0000001:x', { done: true }))]).edges).toEqual([])
  })

  it('finds everything before and after one', () => {
    const c = chainOf('b', [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('x', 'd')])
    expect([...c.before]).toEqual(['b', 'a'])
    expect([...c.after]).toEqual(['b', 'c', 'd'])
  })

  it('puts each a step past the last one it comes after, also when links go round', () => {
    const { step } = stepsOf(['a', 'b', 'c'], [edge('a', 'b'), edge('b', 'c'), edge('a', 'c')])
    expect([...step.values()]).toEqual([0, 1, 2])
    const round = stepsOf(['a', 'b'], [edge('a', 'b'), edge('b', 'a')])
    expect([...round.step.values()]).toEqual([0, 1])
    expect(round.back.size).toBe(1)
  })

  it('lays them out without overlaps, inside the sheet, either way', () => {
    const keys = ['a', 'b', 'c', 'd', 'e', 'x', 'y', 'p', 'q']
    const edges = [edge('a', 'c'), edge('b', 'c'), edge('c', 'd'), edge('c', 'e'), edge('a', 'e'), edge('a', 'x'), edge('a', 'y'), edge('p', 'q'), edge('q', 'p')]
    for (const down of [false, true]) {
      const l = layoutFlow(keys, edges, { ...sizes, down })
      expect(l.at.size).toBe(keys.length)
      expect(l.order).toHaveLength(keys.length)
      expect(l.lines.every((x) => x && !/NaN|Infinity/.test(x.d + x.tip))).toBe(true)
      const boxes = [...l.at.values()]
      for (const [i, p] of boxes.entries()) {
        expect(p.x >= -0.01 && p.y >= -0.01 && p.x + sizes.w <= l.width + 1 && p.y + sizes.h <= l.height + 1).toBe(true)
        for (const q of boxes.slice(i + 1)) expect(Math.abs(p.x - q.x) >= sizes.w - 0.01 || Math.abs(p.y - q.y) >= sizes.h - 0.01).toBe(true)
      }
      const [a, c] = [l.at.get('a')!, l.at.get('c')!]
      expect(down ? c.y > a.y : c.x > a.x).toBe(true)
    }
    expect(layoutFlow([], [], sizes)).toMatchObject({ width: 0, height: 0 })
  })
})
