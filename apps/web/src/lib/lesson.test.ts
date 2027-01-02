import { Capacitor } from '@capacitor/core'
import { describe, expect, it, vi } from 'vitest'
import brain from '../lessons/brain.html?raw'
import periodic from '../lessons/periodic-table.html?raw'
import { LESSON_SANDBOX, canRunLessons, isLessonFile, lessonPage } from './lesson'

const open = (html: string) => {
  const outer = new DOMParser().parseFromString(lessonPage(html), 'text/html')
  return { outer, frame: outer.querySelector('iframe')! }
}

describe('a lesson in a note', () => {
  it('is never given the app’s own origin', () => {
    expect(LESSON_SANDBOX).toBe('allow-scripts')
    expect(open('<p>hi').frame.getAttribute('sandbox')).toBe('allow-scripts')
  })

  it('has a policy around it that names no address', () => {
    const { outer } = open('<p>hi')
    const policy = outer.head.firstElementChild!.getAttribute('content')!
    expect(outer.head.firstElementChild!.getAttribute('http-equiv')).toBe('Content-Security-Policy')
    for (const rule of ["default-src 'none'", "frame-src 'none'", "form-action 'none'"]) expect(policy.split('; ')).toContain(rule)
    expect(policy).not.toMatch(/https?:|wss?:|\*|'self'/)
  })

  it('can’t break out of the frame it’s written into', () => {
    const evil = '<!doctype html><body>"></iframe><script>top.stolen=1</script>&quot;&lt;'
    const { outer, frame } = open(evil)
    expect(outer.querySelectorAll('script')).toHaveLength(0)
    expect(outer.body.children).toHaveLength(1)
    expect(frame.getAttribute('srcdoc')!.endsWith(evil.slice('<!doctype html>'.length))).toBe(true)
  })

  it('puts its own script first, after the doctype', () => {
    expect(open('<!-- by me -->\n<!DOCTYPE html><html>').frame.getAttribute('srcdoc')).toMatch(/^<!-- by me -->\n<!DOCTYPE html><script>/)
    expect(open('<p>x').frame.getAttribute('srcdoc')).toMatch(/^<script>/)
  })

  it('waits for an iOS app that keeps frames away from native code', () => {
    expect(canRunLessons()).toBe(true)
    const native = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
    expect(canRunLessons()).toBe(false)
    vi.stubGlobal('nodaroFramesShut', true)
    expect(canRunLessons()).toBe(true)
    vi.unstubAllGlobals()
    native.mockRestore()
  })

  it('plays web pages only', () => {
    expect(isLessonFile('game.html', '')).toBe(true)
    expect(isLessonFile('game', 'text/html')).toBe(true)
    expect(isLessonFile('notes.pdf', 'application/pdf')).toBe(false)
    expect(isLessonFile('pic.svg', 'image/svg+xml')).toBe(false)
  })

  it('comes with lessons that need nothing from outside', () => {
    for (const page of [brain, periodic]) expect(page.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:|\bsrc=|@import|url\(/)
  })
})
