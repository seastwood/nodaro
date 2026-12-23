import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  addSet,
  createTracker,
  dayKey,
  deleteSet,
  formatValue,
  listTrackers,
  parseValue,
  PRESETS,
  series,
  sessionSummary,
  sessions,
  setDone,
  trackerDone,
  trackerMarkdown,
  trackerSets,
  updateSet,
  updateTracker,
  withIds,
  exportTrackers,
  importTrackers,
  trackerLinesForExport,
  trackerBlocksFromMarkdown,
  getContent,
  noteToMarkdown,
  graphPoints,
  readTracker,
  getTrackers,
  trackerCategories,
  trackerMatches,
} from '../src'

const lift = () => withIds(PRESETS.find((p) => p.key === 'lift')!.fields)

describe('trackers', () => {
  it('keeps sets by day and graphs one point per session', () => {
    const ws = new Y.Doc()
    const fields = lift()
    const [w, r] = fields
    const id = createTracker(ws, { name: 'Bench press', fields })
    addSet(ws, id, { [w.id]: 135, [r.id]: 10 }, { day: '2026-12-01', now: 1 })
    addSet(ws, id, { [w.id]: 145, [r.id]: 8 }, { day: '2026-12-01', now: 2 })
    addSet(ws, id, { [w.id]: 150, [r.id]: 6 }, { day: '2026-12-08', now: 3 })
    const t = listTrackers(ws)[0]
    expect(t.name).toBe('Bench press')
    expect(t.graph.field).toBe(w.id)
    const all = sessions(trackerSets(ws, id))
    expect(all.map((s) => s.day)).toEqual(['2026-12-08', '2026-12-01'])
    expect(series(all, w, 'top')).toEqual([
      { day: '2026-12-01', value: 145 },
      { day: '2026-12-08', value: 150 },
    ])
    expect(series(all, r, 'total').map((p) => p.value)).toEqual([18, 6])
    expect(sessionSummary(all[1], fields, w.id)).toBe('2 sets · best 145 lb × 8')
    expect(sessionSummary(all[0], fields, w.id)).toBe('150 lb × 6')
  })

  it('edits and deletes sets, marks days done, and leaves out days without the field', () => {
    const ws = new Y.Doc()
    const fields = lift()
    const id = createTracker(ws, { name: 'Squat', fields })
    const sid = addSet(ws, id, { [fields[0].id]: 100 }, { day: '2026-12-02' })!
    addSet(ws, id, { [fields[1].id]: 12 }, { day: '2026-12-03' })
    updateSet(ws, id, sid, { [fields[0].id]: 110, [fields[1].id]: '' })
    expect(trackerSets(ws, id)[0].v).toEqual({ [fields[0].id]: 110 })
    expect(series(sessions(trackerSets(ws, id)), fields[0], 'top')).toEqual([{ day: '2026-12-02', value: 110 }])
    setDone(ws, id, '2026-12-03', true)
    expect([...trackerDone(ws, id)]).toEqual(['2026-12-03'])
    deleteSet(ws, id, sid)
    expect(trackerSets(ws, id)).toHaveLength(1)
    updateTracker(ws, id, { trashedAt: 5 })
    expect(listTrackers(ws)[0].trashedAt).toBe(5)
  })

  it('merges sets added on two devices', () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    const fields = lift()
    const id = createTracker(a, { name: 'Row', fields })
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    addSet(a, id, { [fields[0].id]: 50 })
    addSet(b, id, { [fields[0].id]: 55 })
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    expect(trackerSets(a, id)).toHaveLength(2)
    expect(trackerSets(b, id)).toHaveLength(2)
  })

  it('reads typed values', () => {
    expect(parseValue('number', '7,5')).toBe(7.5)
    expect(parseValue('number', 'abc')).toBeNull()
    expect(parseValue('time', '1:30')).toBe(90)
    expect(parseValue('time', '1:02:03')).toBe(3723)
    expect(parseValue('time', '45')).toBe(2700)
    expect(parseValue('time', '1h 20m')).toBe(4800)
    expect(parseValue('time', '90s')).toBe(90)
    expect(parseValue('check', 'yes')).toBe(true)
    expect(formatValue('time', 3723)).toBe('1:02:03')
    expect(formatValue('time', 90)).toBe('1:30')
    expect(formatValue('number', 7.5)).toBe('7.5')
  })

  it('writes Markdown, newest first', () => {
    const ws = new Y.Doc()
    const fields = lift()
    const id = createTracker(ws, { name: 'Curl', fields })
    addSet(ws, id, { [fields[0].id]: 30, [fields[1].id]: 12 }, { day: '2026-12-01' })
    const md = trackerMarkdown(listTrackers(ws)[0], sessions(trackerSets(ws, id)))
    expect(md).toEqual(['📈 **Tracker: Curl** (Weight (lb), Reps)', '- 2026-12-01: 30 lb × 12'])
  })

  it('dayKey is local', () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59).getTime())).toBe('2026-01-05')
  })
})

describe('trackers in a backup', () => {
  const setup = () => {
    const ws = new Y.Doc()
    const fields = lift()
    const id = createTracker(ws, { name: 'Bench press', fields })
    addSet(ws, id, { [fields[0].id]: 135, [fields[1].id]: 10 }, { day: '2026-12-01', now: 1 })
    addSet(ws, id, { [fields[0].id]: 145, [fields[1].id]: 8 }, { day: '2026-12-08', now: 2 })
    setDone(ws, id, '2026-12-08', true)
    const note = new Y.Doc()
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText('Monday')])
    const el = new Y.XmlElement('tracker')
    el.setAttribute('trackerId', id)
    el.setAttribute('name', 'Bench press')
    const after = new Y.XmlElement('paragraph')
    after.insert(0, [new Y.XmlText('Then stretch')])
    getContent(note).insert(0, [p, el, after])
    return { ws, id, note }
  }

  it('comes back whole on another device, and merges with what is there', () => {
    const { ws, id } = setup()
    const saved = JSON.parse(JSON.stringify(exportTrackers(ws)))
    const other = new Y.Doc()
    expect(importTrackers(other, saved)).toBe(1)
    expect(exportTrackers(other)).toEqual(exportTrackers(ws))
    // again: nothing new
    expect(importTrackers(other, saved)).toBe(0)
    // a set logged here since: kept, and the backup's added back
    addSet(other, id, { x: 1 }, { day: '2026-12-15', now: 3 })
    expect(importTrackers(other, saved)).toBe(0)
    expect(trackerSets(other, id)).toHaveLength(3)
    expect(importTrackers(other, 'junk')).toBe(0)
    expect(importTrackers(other, [{ id: '../x' }, null])).toBe(0)
  })

  it('is marked in the Markdown, with every session, and turns back into its block', () => {
    const { ws, id, note } = setup()
    const md = noteToMarkdown(note, { trackerLines: trackerLinesForExport(ws) })
    expect(md).toContain(`<!-- nodaro:tracker ${id} -->`)
    expect(md).toContain('2026-12-01')
    const blocks: { type: string; attrs?: Record<string, unknown> }[] = []
    const back = trackerBlocksFromMarkdown(md, (x) => (x === id ? 'Bench press' : null), blocks)
    expect(blocks).toEqual([{ type: 'tracker', attrs: { trackerId: id, name: 'Bench press' } }])
    expect(back).toContain('⟦B0⟧')
    expect(back).not.toContain('2026-12-01')
    expect(back).toContain('Monday')
    expect(back).toContain('Then stretch')
    // a tracker that isn't there: left as text
    const none: typeof blocks = []
    expect(trackerBlocksFromMarkdown(md, () => null, none)).toBe(md)
    expect(none).toEqual([])
  })

  it('graphs reps beside weight: the best set\'s own reps', () => {
    const ws = new Y.Doc()
    const fields = lift()
    const [w, r] = fields
    const id = createTracker(ws, { name: 'Lat pull downs', fields })
    const t = readTracker(getTrackers(ws).get(id)!)
    expect(t.graph).toEqual({ field: w.id, how: 'top', also: r.id })
    addSet(ws, id, { [w.id]: 125, [r.id]: 8 }, { day: '2026-12-14', now: 1 })
    addSet(ws, id, { [w.id]: 130, [r.id]: 5 }, { day: '2026-12-14', now: 2 })
    addSet(ws, id, { [w.id]: 130, [r.id]: 6 }, { day: '2026-12-14', now: 3 })
    addSet(ws, id, { [w.id]: 135 }, { day: '2026-12-16', now: 4 })
    const all = sessions(trackerSets(ws, id), trackerDone(ws, id))
    expect(graphPoints(all, fields, t.graph)).toEqual([
      { day: '2026-12-14', value: 130, also: 6 },
      { day: '2026-12-16', value: 135, also: null },
    ])
    expect(graphPoints(all, fields, { ...t.graph, how: 'total' })[0]).toEqual({ day: '2026-12-14', value: 385, also: 19 })
    // "only" sticks (stored as ''), and survives an export and import
    updateTracker(ws, id, { graph: { ...t.graph, also: null } })
    expect(readTracker(getTrackers(ws).get(id)!).graph.also).toBeNull()
    const back = new Y.Doc()
    importTrackers(back, JSON.parse(JSON.stringify(exportTrackers(ws))))
    expect(readTracker(getTrackers(back).get(id)!).graph.also).toBeNull()
  })

  it('keeps a goal / notes with the tracker', () => {
    const ws = new Y.Doc()
    const id = createTracker(ws, { name: 'Squat', fields: lift() })
    expect(readTracker(getTrackers(ws).get(id)!).description).toBe('')
    updateTracker(ws, id, { description: '  3 sets of 8–10 reps\nseat at 4 ' })
    const t = readTracker(getTrackers(ws).get(id)!)
    expect(t.description).toBe('3 sets of 8–10 reps\nseat at 4')
    expect(trackerMarkdown(t, [])[1]).toBe('- Goal / notes: 3 sets of 8–10 reps / seat at 4')
    const back = new Y.Doc()
    importTrackers(back, JSON.parse(JSON.stringify(exportTrackers(ws))))
    expect(readTracker(getTrackers(back).get(id)!).description).toBe('3 sets of 8–10 reps\nseat at 4')
  })

  it('has a category, to find it among many', () => {
    const ws = new Y.Doc()
    const make = (name: string, category?: string) => createTracker(ws, { name, fields: lift(), category })
    const squat = make('Barbell Squats', ' Legs ')
    make('Leg curls', 'legs')
    const bench = make('Bench press')
    updateTracker(ws, bench, { category: 'Chest' })
    const get = (id: string) => readTracker(getTrackers(ws).get(id)!)
    expect(get(squat).category).toBe('Legs')
    expect(trackerCategories(listTrackers(ws))).toEqual([
      { name: 'Chest', count: 1 },
      { name: 'Legs', count: 2 },
    ])
    expect(trackerMatches(get(bench), 'press chest')).toBe(true)
    expect(trackerMatches(get(squat), 'chest')).toBe(false)
    expect(trackerMarkdown(get(squat), [])).toContain('- Category: Legs')
    const back = new Y.Doc()
    importTrackers(back, JSON.parse(JSON.stringify(exportTrackers(ws))))
    expect(readTracker(getTrackers(back).get(squat)!).category).toBe('Legs')
    updateTracker(ws, bench, { category: '' })
    expect(get(bench).category).toBe('')
  })
})
