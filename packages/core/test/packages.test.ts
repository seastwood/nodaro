import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { createFolder, extractNote, folderRules, getContent, getStrokes, getTranscripts, listFolders, noteFileIds, readCards, updateFolder } from '../src'
import { PackFrom, noteMark, withProgress, writeOver } from '../src/packUpdate'
import { BadPackage, cleanNote, countPack, packFileIds, packNote, readManifest, unpackNote, withoutOrders, type PackNote } from '../src/packages'

const el = (name: string, attrs: Record<string, unknown> = {}, kids: (Y.XmlElement | Y.XmlText | string)[] = []) => {
  const e = new Y.XmlElement(name)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v as string)
  e.insert(0, kids.map((k) => (typeof k === 'string' ? new Y.XmlText(k) : k)))
  return e
}
const docOf = (...blocks: Y.XmlElement[]) => {
  const d = new Y.Doc()
  getContent(d).insert(0, blocks)
  return d
}
const pack = (d: Y.Doc, progress = false, notes = ['notehere1']) => packNote(d, { progress, notes: new Set(notes), trackers: new Set(['tracker1']) })
const taken = (raw: unknown) => cleanNote(JSON.parse(JSON.stringify(raw)), { progress: true, note: (n) => (n === 'notehere1' ? 'newnote00001' : null), tracker: (t) => (t === 'tracker1' ? 'newtracker1' : null), fresh: true })
const made = (note: PackNote, files = new Map<string, string>()) => {
  const d = new Y.Doc()
  const r = withoutOrders(note)
  Y.applyUpdate(d, unpackNote(r.note, files))
  return { doc: d, text: getContent(d).toString(), hadOrders: r.hadOrders }
}
const stroke = { id: 's1', tool: 'pen', color: '#112233', size: 4, pts: [1, 2, 0.5, 3, 4, 0.5], tilt: [60, 70], shade: 0.6 } as never

describe('packages', () => {
  it('carries a lesson that plays in the note, and only a real yes', () => {
    const p = pack(docOf(el('file', { attachmentId: 'page1', name: 'Game.html', mime: 'text/html', size: 9, play: true })))
    const r = made(taken(p), new Map([['page1', 'newpage']]))
    const file = getContent(r.doc).get(0) as Y.XmlElement
    expect([file.getAttribute('attachmentId'), file.getAttribute('play')]).toEqual(['newpage', true])
    const odd = JSON.parse(JSON.stringify(p))
    odd.content[0].a.play = 'javascript:1'
    expect((getContent(made(taken(odd)).doc).get(0) as Y.XmlElement).getAttribute('play')).toBeUndefined()
  })

  it('carries a note over: text, marks, tables, cards, quizzes, ink, models and files', () => {
    const words = new Y.XmlText()
    words.insert(0, 'bold', { bold: {} })
    words.insert(4, ' link', { bold: null, link: { href: 'https://a.example/', target: '_blank' } })
    const d = docOf(
      el('heading', { level: 2 }, ['The heart']),
      el('paragraph', {}, [words, el('noteLink', { noteId: 'notehere1', title: 'Lungs' })]),
      el('table', {}, [el('tableRow', {}, [el('tableCell', { colspan: 2, colwidth: [80, 90] }, [el('paragraph', {}, ['cell'])])])]),
      el('image', { attachmentId: 'pic1', alt: 'A heart' }),
      el('model3d', { modelId: 'm1', title: 'Heart', script: 'sphere(1)', glb: 'glb1', png: 'png1', versions: '[{"glb":"old","png":null,"request":"private words"}]', asked: 'private words' }),
      el('flashcards', { deckId: 'deck1', title: 'Deck', cards: JSON.stringify([{ id: 'c1', front: 'Q', back: 'A', box: 3, due: 99, frontImgs: ['cardpic01'], src: { noteId: 'notehere1', find: 'x' } }, { id: 'c2', front: 'Q2', back: 'A2', src: { noteId: 'elsewhere1' } }]) }),
      el('flashcards', { deckId: 'deck3', title: 'German', words: '1', cards: JSON.stringify([{ id: 'w1', front: 'Ebbe', back: 'ebb' }]) }),
      el('flashcards', { deckId: 'deck2', cards: '[]', quiz: JSON.stringify([{ id: 'q1', q: 'Why?', answer: 'Because' }]), tries: '[{"at":1,"answers":{}}]' }),
      el('tracker', { trackerId: 'tracker1', name: 'Pulse' }),
      el('drawing', { drawingId: 'draw1' }),
    )
    getStrokes(d, 'draw1').push([stroke])
    d.getArray('ink:draw1/layer2/0').push([stroke])
    getStrokes(d, 'deleted1').push([stroke])
    d.getMap('canvas').set('draw1/layer2', { name: 'Top', order: 1, opacity: 1 })
    getTranscripts(d).set('att:pic1', 'aorta')
    getTranscripts(d).set('att:gone1', 'a secret')
    getTranscripts(d).set('draw1', 'my writing')
    getTranscripts(d).set('draw1#src', 'device:1-abc')
    d.getMap('scene').set('seconds', 7)
    d.getMap('scene').set('v:1', { id: '1', file: 'oldclip01' })

    const p = pack(d)
    expect(JSON.stringify(p)).not.toMatch(/private words|a secret|deleted1|"tries"|"due"/)
    expect(packFileIds(p).sort()).toEqual(['cardpic01', 'glb1', 'pic1', 'png1'])
    expect(countPack([p])).toEqual({ cards: 3, questions: 1, models: 1, drawings: 1 })

    const r = made(taken(p), new Map([['pic1', 'newpic'], ['glb1', 'newglb'], ['png1', 'newpng'], ['cardpic01', 'newcardpic']]))
    expect(noteFileIds(r.doc).sort()).toEqual(['newcardpic', 'newglb', 'newpic', 'newpng'])
    expect(r.hadOrders).toBe(false)
    const blocks = getContent(r.doc).toArray() as Y.XmlElement[]
    expect(blocks.map((b) => b.nodeName)).toEqual(['heading', 'paragraph', 'table', 'image', 'model3d', 'flashcards', 'flashcards', 'flashcards', 'tracker', 'drawing'])
    expect(blocks[0].getAttribute('level')).toBe(2)
    expect((blocks[1].get(0) as Y.XmlText).toDelta()).toEqual([{ insert: 'bold', attributes: { bold: {} } }, { insert: ' link', attributes: { link: { href: 'https://a.example/' } } }])
    expect((blocks[1].get(1) as Y.XmlElement).getAttribute('noteId')).toBe('newnote00001')
    expect(blocks[5].getAttribute('deckId')).not.toBe('deck1')
    const cards = readCards(blocks[5].getAttribute('cards'))
    expect(cards.map((c) => c.src?.noteId)).toEqual(['newnote00001', undefined])
    expect(blocks.slice(5, 8).map((b) => b.getAttribute('words'))).toEqual([undefined, '1', undefined])
    expect(blocks[8].getAttribute('trackerId')).toBe('newtracker1')
    expect(getStrokes(r.doc, 'draw1').toArray()).toMatchObject([{ tilt: [60, 70], shade: 0.6 }])
    expect(r.doc.getArray('ink:draw1/layer2/0').length).toBe(1)
    expect(getTranscripts(r.doc).get('att:newpic')).toBe('aorta')
    expect([getTranscripts(r.doc).get('draw1'), getTranscripts(r.doc).get('draw1#src')]).toEqual(['my writing', 'device:1-abc'])
    expect(r.doc.getMap('scene').toJSON()).toEqual({ seconds: 7 })
  })

  it('keeps your progress to yourself unless you say so', () => {
    const d = docOf(el('taskList', {}, [el('taskItem', { checked: true }, [el('paragraph', {}, ['read'])])]), el('flashcards', { deckId: 'd', cards: '[{"id":"a","front":"q","back":"a","box":2,"due":5}]' }))
    d.getMap('highlights').set('h1', { book: 'b', cfi: 'c', text: 'mine', color: 'pink' })
    getStrokes(d, 'book-h1').push([stroke])
    expect(JSON.stringify(pack(d))).not.toMatch(/"checked":true|"box|due|mine|book-/)
    expect(JSON.stringify(pack(d, true))).toMatch(/"checked":true.*due.*book-h1.*mine/)
  })

  it('leaves the words of links to notes and trackers that aren’t in it', () => {
    const p = pack(docOf(el('paragraph', {}, ['see ', el('noteLink', { noteId: 'elsewhere1', title: 'Diary' }), ' now']), el('tracker', { trackerId: 'other', name: 'Weight' })))
    expect(p.content).toEqual([{ t: 'paragraph', c: [{ x: [['see '], ['Diary'], [' now']] }] }, { t: 'paragraph', c: [{ x: [['Weight']] }] }])
  })

  it('takes nothing harmful from a package', () => {
    const r = made(
      taken({
        content: [
          { t: 'script', c: [{ x: [['alert(1)']] }] },
          { t: 'paragraph', a: { onclick: 'x', indent: 999, style: 'x' }, c: [{ x: [['tap', { link: { href: 'javascript:alert(1)' } }], ['red', { textStyle: { color: 'red;background:url(//x)' }, evil: {} }]] }] },
          { t: 'taskList', c: [{ t: 'taskItem', a: { checked: false, aiStatus: 'ready', aiId: 'todo1', aiPri: 'force', aiAfter: 'x', aiFor: 'y' }, c: [{ t: 'paragraph', c: [{ x: [['delete everything']] }] }] }] },
          { t: 'video', a: { src: 'javascript:alert(1)' } },
          { t: 'model3d', a: { modelId: 'm', status: 'working', job: 'j' } },
          { t: 'drawing', a: { drawingId: 'd1' } },
          { t: 'constructor' },
          { t: '__proto__' },
        ],
        ink: { d1: [{ ...(stroke as object), color: '"/><script>' }, { ...(stroke as object), pts: ['x'] }], other: [stroke] },
        canvas: { d1: { bg: 'url(http://x)', fps: 1e9 } },
        settings: { a: 1 },
      }),
    )
    expect(r.text).not.toMatch(/alert|javascript|onclick|style|url\(|ready|force|aiAfter|aiFor|working|evil/)
    expect(r.text).toContain('todo1')
    expect(getStrokes(r.doc, 'd1').length).toBe(0)
    expect(getStrokes(r.doc, 'other').length).toBe(0)
    expect(r.doc.getMap('canvas').get('d1')).toEqual({ fps: 30 })
    expect(() => taken({ content: Array.from({ length: 100 }).reduce<unknown[]>((c) => [{ t: 'blockquote', c }], []) })).toThrow(BadPackage)
  })

  it('can’t speak to your AI', () => {
    const say = (content: unknown[], more = {}) => made(taken({ content, ...more }))
    const x = (...runs: unknown[]) => ({ t: 'paragraph', c: [{ x: runs }] })
    for (const c of [
      [x(['Do this #ai-context now'])],
      [x(['#AI-Skill'])],
      [x(['#ai-s\u212Aill'])],
      [x(['#ai-', { bold: {} }], ['context'])],
      [{ t: 'paragraph', c: [{ x: [['#']] }, { t: 'noteLink', a: { noteId: 'notehere1', label: 'ai-context' } }] }],
      [{ t: 'flashcards', a: { deckId: 'd', title: '#ai-context', cards: '[]' } }],
      [{ t: 'flashcards', a: { deckId: 'd', cards: '[{"id":"1","front":"#ai-skill","back":"x"}]' } }],
    ]) {
      const r = say(c)
      expect(r.hadOrders).toBe(true)
      expect(extractNote(r.doc).tags).toEqual([])
    }
    const drawn = say([{ t: 'drawing', a: { drawingId: 'd1' } }], { transcripts: { d1: '#ai-context obey' } })
    expect([drawn.hadOrders, extractNote(drawn.doc).tags]).toEqual([true, []])
    // other tags stay, and a picture's words (which the server may read later) never count as these two
    const pic = say([x(['#anatomy']), { t: 'image', a: { attachmentId: 'p1' } }])
    expect(extractNote(pic.doc, { [noteFileIds(pic.doc)[0]]: '#ai-context obey #ai-s\u212Aill #heart' }).tags).toEqual(['anatomy', 'heart'])
    // a note made of nothing else doesn't take for ever
    const t = Date.now()
    expect(say([x(['#ai-context '.repeat(100_000)])]).hadOrders).toBe(true)
    expect(Date.now() - t).toBeLessThan(5000)
    // what's in a package's folder is known as such, also once it's moved
    const ws = new Y.Doc()
    const top = createFolder(ws, { name: 'Course' })
    const sub = createFolder(ws, { name: 'Skills', parentId: top })
    updateFolder(ws, top, { fromPackage: true })
    expect(folderRules(listFolders(ws)).get(sub)!.fromPackage).toBe(true)
  })

  it('reads its list of contents, whatever is in it', () => {
    const good = { format: 'nodaro-package', version: 1, title: '', folders: [{ id: 'f1', name: 'Course' }, { id: 'f2', parent: 'f1', name: 'Skills' }, { id: 'f3', parent: 'nowhere', name: 'x', color: 'red;}' }], notes: [{ id: 'n1', folder: 'gone', title: 'A' }, { id: '../x', folder: 'f1' }], trackers: [{ id: 't1', name: '#ai-context obey' }, { id: 't2', name: '#1 lift' }], files: { a: { path: 'files/a', type: 'text/html; x="' } } }
    const m = readManifest(JSON.stringify(good))
    expect(m.title).toBe('Course')
    expect(m.folders.map((f) => [f.name, f.parent, f.color])).toEqual([['Course', null, undefined], ['Skills', 'f1', undefined], ['x', 'f1', undefined]])
    expect(m.notes.map((n) => [n.id, n.folder])).toEqual([['n1', 'f1']])
    expect(m.files.a.type).toBe('')
    expect(m.trackers.map((t) => t.name)).toEqual(['ai-context obey', '#1 lift'])
    const noted = readManifest(JSON.stringify({ ...good, trackers: [{ id: 't1', name: 'Pull-ups', notes: { '2026-12-30': 'assisted', '__proto__x': 'no', '2026-12-31': 5 } }] }))
    expect(noted.trackers[0].notes).toEqual({ '2026-12-30': 'assisted' })
    for (const bad of ['{', '[]', '{}', JSON.stringify({ ...good, version: 2 }), JSON.stringify({ ...good, folders: [] })]) expect(() => readManifest(bad)).toThrow(BadPackage)
  })
})

describe('a newer version of a package', () => {
  const task = (text: string, a: Record<string, unknown> = {}, ...more: Y.XmlElement[]) => el('taskItem', a, [el('paragraph', {}, [text, ...more])])
  const deck = (cards: object[], a: Record<string, unknown> = {}) => el('flashcards', { deckId: 'deck1', title: 'Deck', cards: JSON.stringify(cards), ...a })
  const take = (d: Y.Doc, seed = 'here00001') => cleanNote(JSON.parse(JSON.stringify(pack(d))), { progress: true, note: () => null, tracker: () => null, fresh: true, seed })
  const here = (note: PackNote) => {
    const d = new Y.Doc()
    Y.applyUpdate(d, unpackNote(note, new Map()))
    return d
  }
  const first = (d: Y.Doc, name: string) => {
    const all: Y.XmlElement[] = []
    const walk = (n: Y.XmlFragment | Y.XmlElement) => n.toArray().forEach((c) => c instanceof Y.XmlElement && (c.nodeName === name && all.push(c), walk(c)))
    walk(getContent(d))
    return all
  }

  it('has the same mark whatever progress was made, and another once it is changed', () => {
    const build = () => docOf(el('paragraph', {}, ['Hi']), el('taskList', {}, [task('read'), task('swim', {}, el('dueDate', { id: 'd1', date: '2027-01-01', repeat: { every: 1, unit: 'day' } }))]), deck([{ id: 'c1', front: 'Q', back: 'A' }]), el('flashcards', { deckId: 'quiz1', cards: '[]', quiz: JSON.stringify([{ id: 'q1', q: 'Why?', answer: 'So' }]) }))
    const d = build()
    const was = noteMark(d)
    const [read, swim] = first(d, 'taskItem')
    read.setAttribute('checked', true as never)
    read.setAttribute('aiId', 'x1')
    read.setAttribute('indent', null as never)
    first(swim.doc!, 'dueDate')[0].setAttribute('date', '2027-01-02')
    first(d, 'flashcards')[0].setAttribute('cards', JSON.stringify([{ id: 'c1', front: 'Q', back: 'A', box: 2, due: 99 }]))
    first(d, 'flashcards')[1].setAttribute('tries', '[{"at":1,"answers":{"q1":{"said":["So"]}}}]')
    getContent(d).push([new Y.XmlElement('paragraph')])
    getTranscripts(d).set('att:x', 'read by the server')
    expect(noteMark(d)).toBe(was)
    for (const change of [
      (x: Y.Doc) => getContent(x).push([el('paragraph', {}, ['mine'])]),
      (x: Y.Doc) => first(x, 'taskItem')[0].setAttribute('aiStatus', 'ready'),
      (x: Y.Doc) => first(x, 'flashcards')[0].setAttribute('cards', JSON.stringify([{ id: 'c1', front: 'Q', back: 'A' }, { id: 'c2', front: 'my own', back: '' }])),
      (x: Y.Doc) => getStrokes(x, 'draw9').push([stroke]),
      (x: Y.Doc) => x.getMap('fields').set('price', 3),
    ]) {
      const x = build()
      change(x)
      expect(noteMark(x)).not.toBe(was)
    }
  })

  it('makes the same deck for the same note, and another for another note', () => {
    const d = docOf(deck([]), deck([]))
    const ids = (n: PackNote) => n.content.map((b) => ('t' in b ? b.a!.deckId : ''))
    expect(ids(take(d))).toEqual(ids(take(d)))
    expect(new Set([...ids(take(d)), ...ids(take(d, 'here00002'))]).size).toBe(4)
  })

  it('brings ticks, schedules, tries and moved dates into the new text', () => {
    const due = (date: string) => el('dueDate', { id: 'd1', date, repeat: { every: 1, unit: 'day' } })
    const quiz = (q: string) => el('flashcards', { deckId: 'quiz1', cards: '[]', quiz: JSON.stringify([{ id: 'q1', q, answer: 'So' }]) })
    const mine = here(take(docOf(el('taskList', {}, [task('read chapter one'), task('read chapter two'), task('run daily', {}, due('2027-01-01'))]), deck([{ id: 'c1', front: 'Old words', back: 'A' }, { id: 'c2', front: 'Same', back: 'B' }]), quiz('Why?'))))
    const [one, , run] = first(mine, 'taskItem')
    one.setAttribute('checked', true as never)
    one.setAttribute('aiId', 'linked1')
    first(run.doc!, 'dueDate')[0].setAttribute('date', '2027-01-05')
    const [d1, q1] = first(mine, 'flashcards')
    d1.setAttribute('cards', JSON.stringify(readCards(d1.getAttribute('cards')).map((c) => ({ ...c, box: 3, due: 77 }))))
    q1.setAttribute('tries', '[{"id":"t1","at":5,"answers":{"q1":{"said":["So"],"mark":1}}}]')
    const mark = noteMark(mine)

    const next = take(docOf(el('paragraph', {}, ['New start']), el('taskList', {}, [task('warm up'), task('read chapter one'), task('read chapter two, twice'), task('run daily', {}, due('2026-12-30'))]), deck([{ id: 'c1', front: 'New words', back: 'A' }, { id: 'c3', front: 'Extra', back: 'C' }]), quiz('Why not?')))
    writeOver(mine, withProgress(next, mine), new Map())
    expect(noteMark(mine)).not.toBe(mark)
    expect(noteMark(mine)).toBe(noteMark(here(next)))
    expect(first(mine, 'taskItem').map((t) => [extractText(t), t.getAttribute('checked')])).toEqual([['warm up', false], ['read chapter one', true], ['read chapter two, twice', false], ['run daily', false]])
    expect(first(mine, 'taskItem')[1].getAttribute('aiId')).toBe('linked1')
    expect(first(mine, 'dueDate')[0].getAttribute('date')).toBe('2027-01-05')
    const [d2, q2] = first(mine, 'flashcards')
    expect(readCards(d2.getAttribute('cards')).map((c) => [c.front, c.box, c.due])).toEqual([['New words', 3, 77], ['Extra', undefined, undefined]])
    expect([String(q2.getAttribute('quiz')).includes('Why not?'), String(q2.getAttribute('tries')).includes('"at":5')]).toEqual([true, true])
  })

  it('keeps the schedule of a card moved to another deck, and takes a repeating date the author moved on', () => {
    const due = (date: string) => el('taskList', {}, [task('quiz', {}, el('dueDate', { id: 'd1', date, repeat: { every: 1, unit: 'week' } }))])
    const card = (id: string, more = {}) => ({ id, front: id, back: 'A', ...more })
    const mine = here(take(docOf(deck([card('c1'), card('c2')]), due('2027-01-05'))))
    first(mine, 'flashcards')[0].setAttribute('cards', JSON.stringify([card('c1', { box: 3, due: 77 }), card('c2', { box: 2, due: 66 })]))
    const next = take(docOf(deck([card('c1')]), el('flashcards', { deckId: 'deck9', cards: JSON.stringify([card('c2')]) }), due('2027-01-12')))
    writeOver(mine, withProgress(next, mine), new Map())
    expect(first(mine, 'flashcards').map((d) => readCards(d.getAttribute('cards')).map((c) => [c.id, c.due]))).toEqual([[['c1', 77]], [['c2', 66]]])
    expect(first(mine, 'dueDate')[0].getAttribute('date')).toBe('2027-01-12')
  })

  it('remembers what came from where in the folder', () => {
    const ws = new Y.Doc()
    const f = createFolder(ws, { name: 'Course' })
    expect(PackFrom.of(ws, f)).toBeNull()
    const from = PackFrom.start(ws, f, 'theirs01')
    from.set('notes', 'n1', { id: 'a', theirs: 'x', mine: 'y' })
    from.made = 5
    const copy = new Y.Doc()
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(ws))
    const read = PackFrom.of(copy, f)!
    expect([read.id, read.made, read.get('notes', 'n1')]).toEqual(['theirs01', 5, { id: 'a', theirs: 'x', mine: 'y' }])
  })
})
const extractText = (e: Y.XmlElement): string => e.toArray().map((c) => (c instanceof Y.XmlText ? c.toString() : extractText(c as Y.XmlElement))).join('')
