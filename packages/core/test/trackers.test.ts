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
  trackerSummary,
  oneRepMax,
  setDayNote,
  trackerNotes,
  trackerSessions,
  wasLogged,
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

  it('calls the set with the most reps the best when the weights are the same', () => {
    const fields = lift()
    const [w, r] = fields
    const session = (...sets: [number | null, number][]) => {
      const ws = new Y.Doc()
      const id = createTracker(ws, { name: 'Back extensions', fields })
      sets.forEach(([weight, reps], i) => addSet(ws, id, { ...(weight === null ? {} : { [w.id]: weight }), [r.id]: reps }, { day: '2026-12-28', now: i + 1 }))
      return sessions(trackerSets(ws, id))[0]
    }
    expect(sessionSummary(session([0, 20], [0, 16], [0, 13]), fields, w.id)).toBe('3 sets · best 0 lb × 20')
    expect(sessionSummary(session([0, 13], [0, 20], [0, 16]), fields, w.id)).toBe('3 sets · best 0 lb × 20')
    // the weight still comes first, and no weight at all doesn't matter
    expect(sessionSummary(session([100, 12], [135, 5], [135, 8], [135, 6]), fields, w.id)).toBe('4 sets · best 135 lb × 8')
    expect(sessionSummary(session([null, 20], [null, 13]), fields, w.id)).toBe('2 sets · best 20')
    // the graph shows reps: the most reps, then the heavier
    expect(sessionSummary(session([50, 10], [60, 10], [70, 8]), fields, r.id)).toBe('3 sets · best 60 lb × 10')
  })

  it('calls the fastest the best over the same distance, but the longest hold with the same weight', () => {
    const best = (unit: string) => {
      const ws = new Y.Doc()
      const fields = withIds([{ name: 'Time', kind: 'time' }, { name: 'Main', kind: 'number', unit }])
      const [t, main] = fields
      const id = createTracker(ws, { name: 'x', fields })
      ;[480, 430, 450].forEach((s, i) => addSet(ws, id, { [t.id]: s, [main.id]: 1 }, { day: '2026-12-28', now: i + 1 }))
      addSet(ws, id, { [main.id]: 1 }, { day: '2026-12-28', now: 9 })
      return sessionSummary(sessions(trackerSets(ws, id))[0], fields, main.id)
    }
    expect(best('mi')).toBe('4 sets · best 7:10 · 1 mi')
    expect(best('lb')).toBe('4 sets · best 8:00 · 1 lb')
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

describe('a note about a day', () => {
  const setup = () => {
    const ws = new Y.Doc()
    const fields = lift()
    const id = createTracker(ws, { name: 'Pull-ups', fields })
    addSet(ws, id, { [fields[0].id]: 0, [fields[1].id]: 8 }, { day: '2026-12-30', now: 1 })
    setDayNote(ws, id, '2026-12-30', ' assisted\ngreen band ')
    return { ws, id, fields, t: () => readTracker(getTrackers(ws).get(id)!) }
  }
  it('is kept with its day, changed and taken away', () => {
    const { ws, id } = setup()
    expect(trackerSessions(ws, id)[0].note).toBe('assisted\ngreen band')
    setDayNote(ws, id, 'yesterday', 'no')
    expect(trackerNotes(ws, id).size).toBe(1)
    setDayNote(ws, id, '2026-12-30', '  ')
    expect(trackerNotes(ws, id).size).toBe(0)
  })
  it('can be on a day without sets, which then isn’t a session in the figures', () => {
    const { ws, id, t } = setup()
    setDayNote(ws, id, '2026-12-31', 'sore shoulder')
    const all = trackerSessions(ws, id)
    expect(all.map((s) => [s.day, wasLogged(s)])).toEqual([['2026-12-31', false], ['2026-12-30', true]])
    expect(graphPoints(all, t().fields, t().graph)).toHaveLength(1)
    const line = trackerSummary(t(), all)
    expect(line).toContain('1 session since 2026-12-30 | latest 2026-12-30')
    expect(line).toContain('my notes: 2026-12-31: sore shoulder; 2026-12-30: assisted / green band')
    expect(trackerMarkdown(t(), all).slice(1)).toEqual(['- 2026-12-31: (note: sore shoulder)', '- 2026-12-30: 0 lb × 8 (note: assisted / green band)'])
  })
  it('doesn’t push sets out of a short history', () => {
    const { ws, id, t } = setup()
    for (const d of ['2026-12-31', '2027-01-01', '2027-01-02']) setDayNote(ws, id, d, 'resting')
    addSet(ws, id, { [t().fields[1].id]: 7 }, { day: '2026-12-29', now: 2 })
    const md = trackerMarkdown(t(), trackerSessions(ws, id), 1)
    expect(md.slice(1)).toEqual(['- 2027-01-02: (note: resting)', '- 2026-12-30: 0 lb × 8 (note: assisted / green band)', '- … 1 earlier sessions'])
  })
  it('merges notes first written on two devices', () => {
    const { ws, id } = setup()
    const other = new Y.Doc()
    Y.applyUpdate(other, Y.encodeStateAsUpdate(ws))
    setDayNote(ws, id, '2026-12-28', 'here')
    setDayNote(other, id, '2026-12-29', 'there')
    Y.applyUpdate(ws, Y.encodeStateAsUpdate(other))
    expect([...trackerNotes(ws, id).keys()].sort()).toEqual(['2026-12-28', '2026-12-29', '2026-12-30'])
  })
  it('comes back from a backup, without replacing what is there', () => {
    const { ws, id } = setup()
    const saved = JSON.parse(JSON.stringify(exportTrackers(ws)))
    const back = new Y.Doc()
    importTrackers(back, saved)
    expect(exportTrackers(back)).toEqual(exportTrackers(ws))
    setDayNote(back, id, '2026-12-30', 'mine')
    expect(importTrackers(back, saved)).toBe(0)
    expect(trackerNotes(back, id).get('2026-12-30')).toBe('mine')
  })
})

describe('a tracker in one line, for AI', () => {
  const make = (preset: string, name: string, description = '') => {
    const ws = new Y.Doc()
    const fields = withIds(PRESETS.find((p) => p.key === preset)!.fields)
    const id = createTracker(ws, { name, fields, description })
    let now = 1
    const log = (day: string, ...v: (number | boolean)[]) => addSet(ws, id, Object.fromEntries(v.map((x, i) => [fields[i].id, x])), { day, now: now++ })
    const line = () => trackerSummary(readTracker(getTrackers(ws).get(id)!), sessions(trackerSets(ws, id), trackerDone(ws, id)))
    return { ws, id, fields, log, line }
  }
  it('gives a lift its latest sets, highest, course and one-rep max', () => {
    const t = make('lift', 'Bench Press', '3 sets, 8-10 reps')
    t.log('2026-12-07', 115, 10)
    t.log('2026-12-14', 125, 8)
    t.log('2026-12-21', 135, 7)
    t.log('2026-12-21', 135, 9)
    const line = t.line()
    expect(line).toContain('📈 Bench Press (3 sets, 8-10 reps) – 3 sessions since 2026-12-07')
    expect(line).toContain('latest 2026-12-21: 135 lb × 7; 135 lb × 9')
    expect(line).toContain('highest weight 135 lb × 9 on 2026-12-21')
    expect(line).toContain('oldest to newest: 115 lb, 125 lb, 135 lb')
    expect(line).toContain('estimated one-rep max 176 lb')
    expect(line).not.toContain('\n')
  })
  it('gives no one-rep max where it means nothing', () => {
    const many = make('lift', 'Push-ups')
    many.log('2026-12-21', 0, 20)
    expect(many.line()).not.toContain('one-rep')
    expect(many.line()).toContain('highest reps')
    const light = make('lift', 'Curls')
    light.log('2026-12-21', 20, 30)
    expect(oneRepMax(trackerSets(light.ws, light.id), light.fields)).toBeNull()
    const run = make('cardio', 'Run')
    run.log('2026-12-21', 1930, 3.1)
    expect(run.line()).toContain('32:10')
    expect(run.line()).not.toContain('one-rep')
  })
  it('handles a habit, and one never logged', () => {
    const t = make('habit', 'Floss')
    expect(t.line()).toContain('nothing logged yet')
    setDone(t.ws, t.id, '2026-12-21', true)
    expect(t.line()).toContain('latest 2026-12-21: done')
  })
})
