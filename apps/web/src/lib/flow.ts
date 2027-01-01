import { refOf, type Card } from './boardCards'

/**
 * The flow (components/Flow.tsx): to-dos as boxes, with a line from each to what comes after it, and another kind from each to
 * the to-dos made from it (by an AI that found them while doing it, or split it or a plan up).
 *
 * Each group of linked to-dos is laid out by itself, in steps: what waits for nothing here comes first, and each other
 * one goes a step past the last one it comes after. The groups go under each other.
 */

/** A to-do in the flow: one of the cards, or one from elsewhere that a card waits for (`card` is null). */
export interface FlowNode {
  key: string
  card: Card | null
  /** '' for one in a locked note */
  text: string
  /** it's a note (a plan) that to-dos here were made from */
  note?: true
}
export interface FlowEdge {
  from: string
  to: string
  /** the one it comes from is finished: it holds nothing up */
  done: boolean
  /** `to` was made from `from`; it doesn't wait for it */
  made?: true
}
export interface FlowGraph {
  nodes: FlowNode[]
  edges: FlowEdge[]
  /** the ones without a link to another that's shown */
  loose: FlowNode[]
}

/** What's shown: the open to-dos (one an AI dropped too, while others wait for it), and the finished ones if asked. */
export function flowOf(cards: Card[], keys: Map<Card, string>, withDone: boolean): FlowGraph {
  // (in the order of their notes, so an edit doesn't move everything)
  const shown = cards.filter((c) => withDone || c.column !== 'done' || c.stuck).sort((a, b) => (a.noteId < b.noteId ? -1 : a.noteId > b.noteId ? 1 : a.i - b.i))
  const nodes = new Map<string, FlowNode>()
  const byRef = new Map<string, string>()
  for (const c of shown) {
    const key = keys.get(c)!
    nodes.set(key, { key, card: c, text: c.label ?? c.text })
    const ref = refOf(c)
    if (ref && !byRef.has(ref)) byRef.set(ref, key)
  }
  const here = new Set(cards.map(refOf))
  const edges: FlowEdge[] = []
  for (const c of shown) {
    const to = keys.get(c)!
    for (const a of c.after ?? []) {
      let from = byRef.get(a.ref)
      if (!from) {
        // finished and not shown, or from another note
        if (here.has(a.ref) || (a.done && !withDone)) continue
        from = a.ref
        byRef.set(a.ref, from)
        nodes.set(from, { key: from, card: null, text: a.text })
      }
      if (from !== to) edges.push({ from, to, done: a.done })
    }
  }
  for (const c of shown) {
    const to = keys.get(c)!
    const m = c.from
    if (!m) continue
    let from = byRef.get(m.ref)
    if (!from) {
      if (here.has(m.ref) || (m.done && !withDone)) continue
      from = m.ref
      byRef.set(m.ref, from)
      nodes.set(from, { key: from, card: null, text: m.text, ...(m.note ? { note: m.note } : {}) })
    }
    // (one line between two: waiting says more. None back to what it waits for, either: what's first stays first)
    if (from !== to && !edges.some((e) => e.from === from && e.to === to) && !chainOf(to, edges).after.has(from)) edges.push({ from, to, done: false, made: true })
  }
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]))
  const all = [...nodes.values()]
  return { nodes: all.filter((n) => linked.has(n.key)), edges, loose: all.filter((n) => !linked.has(n.key)) }
}

/** Everything before and after one, however far, with itself. */
export function chainOf(key: string, edges: FlowEdge[]): { before: Set<string>; after: Set<string> } {
  const walk = (next: (e: FlowEdge) => [string, string]) => {
    const to = new Map<string, string[]>()
    for (const e of edges) {
      const [a, b] = next(e)
      to.set(a, [...(to.get(a) ?? []), b])
    }
    const seen = new Set([key])
    const stack = [key]
    while (stack.length) for (const k of to.get(stack.pop()!) ?? []) if (!seen.has(k)) (seen.add(k), stack.push(k))
    return seen
  }
  return { before: walk((e) => [e.to, e.from]), after: walk((e) => [e.from, e.to]) }
}

export interface FlowSizes {
  /** a box */
  w: number
  h: number
  /** between two steps, and between two boxes of a step */
  step: number
  gap: number
  /** top to bottom instead of left to right */
  down: boolean
}
export interface FlowLayout {
  at: Map<string, { x: number; y: number }>
  /** in the order of `edges`; `mid`: a point on it, for its button */
  lines: { d: string; tip: string; mid: { x: number; y: number } }[]
  /** the boxes in reading order */
  order: string[]
  width: number
  height: number
}

/** the lane a line that passes a step takes there */
const LANE = 14
/** between two groups */
const APART = 36

/** The steps, from 0. Links that go round in a circle are taken as if one of them weren't there (`back`). */
export function stepsOf(nodes: string[], edges: FlowEdge[]): { step: Map<string, number>; back: Set<FlowEdge> } {
  const out = new Map<string, FlowEdge[]>(nodes.map((n) => [n, []]))
  const into = new Map<string, number>(nodes.map((n) => [n, 0]))
  for (const e of edges) out.get(e.from)!.push(e)
  const back = new Set<FlowEdge>()
  const state = new Map<string, 'open' | 'closed'>()
  for (const start of nodes) {
    if (state.has(start)) continue
    const path = [{ n: start, i: 0 }]
    state.set(start, 'open')
    while (path.length) {
      const top = path[path.length - 1]
      const e = out.get(top.n)![top.i++]
      if (!e) {
        state.set(top.n, 'closed')
        path.pop()
      } else if (state.get(e.to) === 'open') back.add(e)
      else if (!state.has(e.to)) {
        state.set(e.to, 'open')
        path.push({ n: e.to, i: 0 })
      }
    }
  }
  for (const e of edges) if (!back.has(e)) into.set(e.to, into.get(e.to)! + 1)
  const step = new Map<string, number>(nodes.map((n) => [n, 0]))
  const ready = nodes.filter((n) => !into.get(n))
  while (ready.length) {
    const n = ready.pop()!
    for (const e of out.get(n)!) {
      if (back.has(e)) continue
      step.set(e.to, Math.max(step.get(e.to)!, step.get(n)! + 1))
      into.set(e.to, into.get(e.to)! - 1)
      if (!into.get(e.to)) ready.push(e.to)
    }
  }
  return { step, back }
}

/** The groups of nodes linked to each other, the largest first. */
function groupsOf(nodes: string[], edges: FlowEdge[]): string[][] {
  const near = new Map<string, string[]>(nodes.map((n) => [n, []]))
  for (const e of edges) (near.get(e.from)!.push(e.to), near.get(e.to)!.push(e.from))
  const seen = new Set<string>()
  const out: string[][] = []
  for (const start of nodes) {
    if (seen.has(start)) continue
    seen.add(start)
    const group = new Set([start])
    const stack = [start]
    while (stack.length) for (const n of near.get(stack.pop()!)!) if (!seen.has(n)) (seen.add(n), group.add(n), stack.push(n))
    out.push(nodes.filter((n) => group.has(n)))
  }
  return out.sort((a, b) => b.length - a.length)
}

/** a box, or the lane of a line that passes this step */
interface Slot {
  key: string
  size: number
  /** its middle, across the steps */
  at: number
  prev: Slot[]
  next: Slot[]
}

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length

/** Put a step's slots as near as they can be to the middle of what they're linked to, in their order. */
function settle(slots: Slot[], side: 'prev' | 'next', gap: number) {
  const want = slots.map((s) => (s[side].length ? mean(s[side].map((x) => x.at)) : s.at))
  let end = -Infinity
  slots.forEach((s, i) => {
    s.at = Math.max(want[i], end + s.size / 2)
    end = s.at + s.size / 2 + gap
  })
  // (pushed on by each other: shared out over both sides)
  const off = mean(slots.map((s, i) => want[i] - s.at))
  for (const s of slots) s.at += off
}

export function layoutFlow(keys: string[], edges: FlowEdge[], z: FlowSizes): FlowLayout {
  const along = z.down ? z.h : z.w
  const across = z.down ? z.w : z.h
  const at: FlowLayout['at'] = new Map()
  const lines: FlowLayout['lines'] = new Array(edges.length)
  const index = new Map(edges.map((e, i) => [e, i]))
  const order: string[] = []
  let top = 0
  let width = 0
  const groupOf = new Map<string, number>()
  const groups = groupsOf(keys, edges)
  groups.forEach((g, i) => g.forEach((k) => groupOf.set(k, i)))
  const edgesOf: FlowEdge[][] = groups.map(() => [])
  for (const e of edges) edgesOf[groupOf.get(e.from)!].push(e)

  groups.forEach((group, g) => {
    const { step, back } = stepsOf(group, edgesOf[g])
    const steps: Slot[][] = []
    const slot = (key: string, s: number, size: number): Slot => {
      const made: Slot = { key, size, at: 0, prev: [], next: [] }
      ;(steps[s] ??= []).push(made)
      return made
    }
    const boxes = new Map(group.map((k) => [k, slot(k, step.get(k)!, across)]))
    const lanes = new Map<FlowEdge, Slot[]>()
    for (const e of edgesOf[g]) {
      if (back.has(e)) continue
      let last = boxes.get(e.from)!
      const passed: Slot[] = []
      for (let s = step.get(e.from)! + 1; s <= step.get(e.to)!; s++) {
        const next = s === step.get(e.to)! ? boxes.get(e.to)! : slot('', s, LANE)
        last.next.push(next)
        next.prev.push(last)
        if (!next.key) passed.push(next)
        last = next
      }
      lanes.set(e, passed)
    }
    // fewer crossings: each step in the order of what it's linked to, forwards and backwards
    const rank = new Map<Slot, number>()
    const number = (s: Slot[]) => s.forEach((x, i) => rank.set(x, i))
    steps.forEach(number)
    for (let turn = 0; turn < 6; turn++) {
      const side = turn % 2 ? 'next' : 'prev'
      for (const s of turn % 2 ? [...steps].reverse() : steps) {
        const want = new Map(s.map((x) => [x, x[side].length ? mean(x[side].map((y) => rank.get(y)!)) : rank.get(x)!]))
        s.sort((a, b) => want.get(a)! - want.get(b)!)
        number(s)
      }
    }
    for (const side of ['prev', 'next', 'prev'] as const) for (const s of side === 'next' ? [...steps].reverse() : steps) settle(s, side, z.gap)

    const low = Math.min(...steps.map((s) => s[0].at - s[0].size / 2))
    const high = Math.max(...steps.map((s) => s[s.length - 1].at + s[s.length - 1].size / 2))
    const start = (s: number) => s * (along + z.step)
    /** along the steps, and across them → on the sheet */
    const point = (a: number, c: number) => (z.down ? { x: c - low, y: top + a } : { x: a, y: top + c - low })
    for (const s of steps) for (const x of s) if (x.key) (at.set(x.key, point(start(step.get(x.key)!), x.at - across / 2)), order.push(x.key))
    const xy = (a: number, c: number) => ((p) => `${round(p.x)} ${round(p.y)}`)(point(a, c))
    const bend = (a1: number, c1: number, a2: number, c2: number, reach = Math.abs(a2 - a1) / 2) => `C${xy(a1 + reach, c1)} ${xy(a2 - reach, c2)} ${xy(a2, c2)}`
    for (const e of edgesOf[g]) {
      const [from, to] = [boxes.get(e.from)!, boxes.get(e.to)!]
      let a = start(step.get(e.from)!) + along
      let c = from.at
      let d = `M${xy(a, c)}`
      for (const [i, lane] of (lanes.get(e) ?? []).entries()) {
        const s = start(step.get(e.from)! + 1 + i)
        d += `${bend(a, c, s, lane.at)}L${xy(s + along, lane.at)}`
        ;[a, c] = [s + along, lane.at]
      }
      const end = start(step.get(e.to)!) - 6
      d += back.has(e) ? bend(a, c, end, to.at, z.step) : bend(a, c, end, to.at)
      const [p, q, r] = [point(end + 6, to.at), point(end - 2, to.at - 4.5), point(end - 2, to.at + 4.5)]
      lines[index.get(e)!] = { d, tip: `M${round(p.x)} ${round(p.y)}L${round(q.x)} ${round(q.y)}L${round(r.x)} ${round(r.y)}Z`, mid: point((a + end) / 2, (c + to.at) / 2) }
    }
    width = Math.max(width, z.down ? high - low : start(steps.length - 1) + along)
    top += (z.down ? start(steps.length - 1) + along : high - low) + APART
  })
  return { at, lines, order, width: Math.ceil(width), height: Math.ceil(Math.max(0, top - APART)) }
}

const round = (n: number) => Math.round(n * 10) / 10
