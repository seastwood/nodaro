// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'

vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ GlobalWorkerOptions: {} }))
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({ default: '' }))
import { pdfWords } from './pdfView'

it('words selected in a PDF read as one piece', () => {
  expect(pdfWords('The bear-\ning is  greased\nonce a year. ')).toBe('The bearing is greased once a year.')
  expect(pdfWords('pages 12-\n14, a well-known case')).toBe('pages 12- 14, a well-known case')
})
