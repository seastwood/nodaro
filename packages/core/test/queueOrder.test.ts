import { describe, expect, it } from 'vitest'
import { beforePause, compareQueue, inQueueOrder, reorderQueue, type Priority } from '../src'

const t = (ref: string, priority: Priority | null = null, order: number | null = null, at = 0) => ({ ref, priority, order, at })

describe('queue order', () => {
  it('goes by priority, then the place you gave it, then oldest first', () => {
    const list = [t('new', null, null, 30), t('old', null, null, 10), t('placed', null, 5, 50), t('low', 'low', 1), t('high', 'high', null, 99), t('force', 'force')]
    expect(inQueueOrder(list).map((x) => x.ref)).toEqual(['force', 'high', 'placed', 'old', 'new', 'low'])
    expect(compareQueue(t('a'), t('b'))).toBe(0)
  })

  it('stops before the first pause point', () => {
    const list: { r: number; pause?: boolean }[] = [{ r: 1 }, { r: 2, pause: true }, { r: 3 }]
    expect(beforePause(list).map((x) => x.r)).toEqual([1])
    expect(beforePause(list.slice(2)).map((x) => x.r)).toEqual([3])
  })

  it('numbers the whole group the first time, then writes only the moved one', () => {
    const list = [t('a', null, null, 1), t('b', null, null, 2), t('c', null, null, 3)]
    const first = reorderQueue(list, 'c', 0)
    expect([...first.entries()]).toEqual([
      ['c', { priority: null, order: 1024 }],
      ['a', { priority: null, order: 2048 }],
      ['b', { priority: null, order: 3072 }],
    ])
    const placed = inQueueOrder(list.map((x) => ({ ...x, order: first.get(x.ref)!.order })))
    expect(placed.map((x) => x.ref)).toEqual(['c', 'a', 'b'])
    // b between c and a: only b, halfway
    const second = reorderQueue(placed, 'b', 1)
    expect([...second.entries()]).toEqual([['b', { priority: null, order: 1536 }]])
    // to the end: a step past the last
    expect([...reorderQueue(placed, 'c', 2).entries()]).toEqual([['c', { priority: null, order: 4096 }]])
  })

  it('takes on the priority of where it lands, never force', () => {
    const list = [t('f', 'force', null), t('h', 'high', 10), t('n', null, 10), t('l', 'low', 10)]
    expect(reorderQueue(list, 'l', 1).get('l')?.priority).toBe('high')
    expect(reorderQueue(list, 'h', 2).get('h')?.priority).toBe(null)
    // to the very top, above a force one: high (force means "start right away", which a drag doesn't say)
    expect(reorderQueue(list, 'n', 0).get('n')?.priority).toBe('high')
    // a moved one keeps its order within the new group
    const moved = inQueueOrder(list.map((x) => (x.ref === 'l' ? { ...x, ...reorderQueue(list, 'l', 1).get('l')! } : x)))
    expect(moved.map((x) => x.ref)).toEqual(['f', 'l', 'h', 'n'])
  })
})
