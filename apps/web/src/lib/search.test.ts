import { describe, expect, it } from 'vitest'
import { forgetNoteText, localText, saveNoteText, searchNotes } from './search'

const long = (word: string) => `${'filler words here '.repeat(2000)}${word}`

describe('a long note, indexed only when something searches', () => {
  it('is found by its newest words, and its text is there at once', async () => {
    await saveNoteText('long', 'Long one', long('zeppelin'))
    expect(localText('long')).toContain('zeppelin')
    expect((await searchNotes('zeppelin')).map((r) => r.noteId)).toEqual(['long'])
    await saveNoteText('long', 'Long one', long('marmalade'))
    expect(localText('long')).toContain('marmalade')
    expect((await searchNotes('marmalade')).map((r) => r.noteId)).toEqual(['long'])
    expect(await searchNotes('zeppelin')).toEqual([])
  })

  it('is gone once forgotten, also before it was ever indexed', async () => {
    await saveNoteText('secret', 'Secret', long('kumquat'))
    await forgetNoteText('secret')
    expect(localText('secret')).toBeNull()
    expect(await searchNotes('kumquat')).toEqual([])
  })

  it('that became short is not overwritten by its older long text', async () => {
    await saveNoteText('shrunk', 'Shrunk', long('walrus'))
    await saveNoteText('shrunk', 'Shrunk', 'just a pelican')
    expect((await searchNotes('pelican')).map((r) => r.noteId)).toEqual(['shrunk'])
    expect(await searchNotes('walrus')).toEqual([])
  })
})
