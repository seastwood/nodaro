import { describe, expect, it } from 'vitest'
import { NO_ERRORS, atMost, heard, reportText, type PageErrors } from './previewReport'

const error = (text: unknown, path = '/a') => ({ type: 'nodaro-preview:error', path, text })
const page = (path: string) => ({ type: 'nodaro-preview:page', path, text: '' })
const report = (errors: PageErrors, log = '') => reportText({ state: 'Running on the server, port 5173', command: 'npm run dev', errors, log, address: 'https://preview.example.com' })

describe('the errors a previewed page tells of', () => {
  it('counts the same one once, and starts again with a new page', () => {
    let e = heard(NO_ERRORS, page('/a'))
    e = heard(heard(heard(e, error('Boom')), error('Boom')), error('Bang'))
    expect(e).toEqual({ path: '/a', list: [{ text: 'Boom', path: '/a', times: 2 }, { text: 'Bang', path: '/a', times: 1 }] })
    expect(heard(e, page('/b'))).toEqual({ path: '/b', list: [] })
  })

  it('ignores anything else, and keeps no more than it can show', () => {
    for (const bad of [null, 'nodaro-preview:closed', 3, {}, error(5), error(' '), { type: 'x', text: 'y' }]) expect(heard(NO_ERRORS, bad)).toBe(NO_ERRORS)
    let e = NO_ERRORS
    for (let i = 0; i < 100; i++) e = heard(e, error(`${i} ${'x'.repeat(9000)}`))
    expect(e.list).toHaveLength(20)
    expect(e.list[0].text).toHaveLength(2000)
    let t = 0
    const ok = atMost(2, () => t)
    t = 5000
    expect([ok(), ok(), ok()]).toEqual([true, true, false])
    t = 6000
    expect(ok()).toBe(true)
  })

  it('makes a text that fits in a to-do, whatever there is', () => {
    expect(report(NO_ERRORS)).toBe('')
    expect(report(NO_ERRORS, 'one\n\ntwo')).toBe('Running on the server, port 5173. Command: npm run dev\nThe end of its output:\none\ntwo')
    expect(report({ path: '/a', list: [{ text: 'TypeError: x\n    at go (https://preview.example.com/main.js:3:1)', path: '/a', times: 2 }] })).toContain('Errors in the page /a:\n- TypeError: x (2 times)\n  at go (/main.js:3:1)')
    // an app that went on to another page by itself
    expect(report(heard(heard(NO_ERRORS, page('/')), error('Boom', '/cart')))).toContain('Errors in the page /:\n- Boom (on /cart)')
    const long = '/p\n'.repeat(200)
    const many = { path: heard(NO_ERRORS, page(long)).path, list: Array.from({ length: 20 }, (_, i) => ({ text: Array.from({ length: 9 }, () => `${i}${'y'.repeat(200)}`).join('\n'), path: heard(NO_ERRORS, page(`${long}/x`)).path, times: 1 })) }
    const text = report(many, Array.from({ length: 99 }, () => 'z'.repeat(290)).join('\n'))
    expect(text.length).toBeLessThanOrEqual(8000)
    expect(text.split('\n').length).toBeLessThanOrEqual(60)
    expect(text).toMatch(/\(and \d+ more\)/)
  })
})
