import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { addVersion, chooseVersion, getContent, noteFileIds, readScene, replaceFileIds, restoreNoteContent, setScene, videoOf, type SceneVersion } from '../src'

const version = (n: number): SceneVersion => ({ id: `version${n}`, file: `clip${n}`, at: n, seconds: 8, shape: 'wide', size: '720p', usd: 0.56, model: 'm', print: `p${n}` })
const clips = (doc: Y.Doc) =>
  getContent(doc)
    .toArray()
    .flatMap((e) => (e instanceof Y.XmlElement && e.nodeName === 'file' ? [e.getAttribute('attachmentId')] : []))

describe('a note’s scene', () => {
  it('keeps every version, with one clip in the note: the chosen one', () => {
    const doc = new Y.Doc()
    expect(readScene(doc)).toEqual({ versions: [], chosen: null, seconds: 10, skip: false })
    expect(doc.share.size).toBe(0)
    addVersion(doc, version(1))
    addVersion(doc, version(2))
    expect(readScene(doc).chosen?.id).toBe('version2')
    expect(clips(doc)).toEqual(['clip2'])
    expect(chooseVersion(doc, 'version1')).toBe(true)
    expect(clips(doc)).toEqual(['clip1'])
    expect(chooseVersion(doc, 'nothing')).toBe(false)
    // its clip taken out of the note: put back with the next choice
    getContent(doc).delete(0, getContent(doc).length)
    chooseVersion(doc, 'version2')
    expect(clips(doc)).toEqual(['clip2'])
  })

  it('counts the files of all versions as the note’s, so they’re sealed with it', () => {
    const doc = new Y.Doc()
    addVersion(doc, version(1))
    addVersion(doc, version(2))
    expect(noteFileIds(doc).sort()).toEqual(['clip1', 'clip2'])
    replaceFileIds(doc, new Map([['clip1', 'sealed1'], ['clip2', 'sealed2']]))
    expect(noteFileIds(doc).sort()).toEqual(['sealed1', 'sealed2'])
    expect(readScene(doc).versions.map((v) => v.file)).toEqual(['sealed1', 'sealed2'])
  })

  it('stays when an older version of the note is brought back, and comes back with a lost note', () => {
    const old = new Y.Doc()
    getContent(old).insert(0, [new Y.XmlElement('paragraph')])
    const doc = new Y.Doc()
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(old))
    addVersion(doc, version(1))
    const lost = new Y.Doc()
    restoreNoteContent(lost, doc)
    expect(readScene(lost).versions).toHaveLength(1)
    restoreNoteContent(doc, old)
    expect(readScene(doc).versions).toHaveLength(1)
  })

  it('takes only lengths and sizes there are', () => {
    const doc = new Y.Doc()
    setScene(doc, { seconds: 40 })
    expect(readScene(doc).seconds).toBe(15)
    setScene(doc, { seconds: 1, skip: true })
    expect(readScene(doc)).toMatchObject({ seconds: 3, skip: true })
    expect(videoOf({ ordered: true, video: {} })).toEqual({ shape: 'wide', size: '720p' })
    expect(videoOf({ ordered: true, video: { size: '8k' as '720p', shape: 'tall' } })).toEqual({ shape: 'tall', size: '720p' })
    expect(videoOf({ ordered: true, video: { off: true } })).toBeNull()
    expect(videoOf({ ordered: false, video: {} })).toBeNull()
  })
})
