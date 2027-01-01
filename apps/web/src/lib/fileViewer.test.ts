import { describe, expect, it } from 'vitest'
import { pageOf, pagePlace, viewKind } from './fileViewer'

describe('how a file is shown', () => {
  it('goes by its type, and by its name when the type says nothing', () => {
    expect(viewKind('a.pdf', 'application/pdf')).toBe('pdf')
    expect(viewKind('a.pdf', '')).toBe('pdf')
    expect(viewKind('run.py', 'application/octet-stream')).toBe('text')
    expect(viewKind('photo.JPG', '')).toBe('picture')
    expect(viewKind('data', 'application/json; charset=utf-8')).toBe('text')
  })
  it('shows a web page as one, never as plain text or a picture', () => {
    expect(viewKind('a.html', 'text/html')).toBe('page')
    expect(viewKind('a.htm', '')).toBe('page')
  })
  it('leaves what only another app can show', () => {
    expect(viewKind('a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBeNull()
    expect(viewKind('a.zip', '')).toBeNull()
  })
})

describe('a link to a page of a PDF', () => {
  it('is told from a place in a book', () => {
    expect(pageOf(pagePlace(12))).toBe(12)
    for (const not of ['', 'page:0', 'page:x', 'page:3x', 'epubcfi(/6/4!/4/2)']) expect(pageOf(not)).toBeNull()
  })
})
