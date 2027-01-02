import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Book } from './foliate/view.js'
import { blocksOf, bookText, flatToc, sentenceSpans } from './words'
import { ReadAloud, sentenceAt, sentencesOf, startOn, voiceFor, type AloudState, type Sentence } from './readAloud'

const page = (body: string) => new DOMParser().parseFromString(`<html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head><title>t</title></head><body>${body}</body></html>`, 'application/xhtml+xml')
const say = (t: string, max?: number) => sentenceSpans(t, 'en', max).map(([a, b]) => t.slice(a, b))

describe('a chapter’s words', () => {
  it('are its paragraphs, tidied, without how a word is said', () => {
    const d = page('<h1>One</h1><div>Loose <p>A  <i>slanted</i>\n word</p> after</div><p><ruby>漢<rt>kan</rt></ruby>字</p><p>a<br/>b</p><script>x</script><p> </p>')
    expect(blocksOf(d).map((b) => b.text.trim())).toEqual(['One', 'Loose', 'A slanted word', 'after', '漢字', 'a', 'b'])
  })
  it('know where they are on the page', () => {
    const [b] = blocksOf(page('<p>A  <i>slanted</i>\n word</p>'))
    expect(b.range(2, 14).toString().replace(/\s+/g, ' ')).toBe('slanted word')
  })
})

describe('sentences', () => {
  it('end where sentences do', () => {
    expect(say('Mr. Smith met Dr. J. Ray. “Why?” she said. It was 3.5 miles.')).toEqual(['Mr. Smith met Dr. J. Ray.', '“Why?” she said.', 'It was 3.5 miles.'])
  })
  it('are cut when they’re long, losing nothing', () => {
    const long = `${'the boats came in, '.repeat(30)}and went.`
    const parts = say(long, 100)
    expect(parts.every((p) => p.length <= 100)).toBe(true)
    expect(parts.join(' ')).toBe(long)
    expect(say('x'.repeat(250), 100).join('')).toBe('x'.repeat(250))
  })
  it('start from a place on the page, or the one it’s in', () => {
    const d = page('<p>One is here. Two is here.</p><p>Three.</p>')
    const list = sentencesOf(d)
    expect(list.map((s) => [s.text, s.lang])).toEqual([['One is here.', 'en'], ['Two is here.', 'en'], ['Three.', 'en']])
    const at = d.createRange()
    const words = d.querySelector('p')!.firstChild!
    at.setStart(words, 16)
    expect(sentenceAt(list, at)).toBe(2)
    expect(sentenceAt(list, at, true)).toBe(1)
    at.setStart(words, 13)
    expect(sentenceAt(list, at, true)).toBe(1)
    expect(sentenceAt(list, null)).toBe(0)
  })
  it('start on the page you’re looking at, without going back to the one before', () => {
    const d = page('<p>One is here and goes on. Two is here.</p><p>Three.</p>')
    const list = sentencesOf(d)
    const words = d.querySelector('p')!.firstChild!
    const at = (n: number) => {
      const r = d.createRange()
      r.setStart(words, n)
      return r
    }
    const said = (r: { list: Sentence[]; at: number }) => r.list.slice(r.at).map((s) => s.text)
    const shows = (...n: number[]) => (r: Range) => n.some((i) => list[i].range === r)
    // the first that starts on the page, wherever the page is said to start
    expect(said(startOn(list, shows(1, 2), null))).toEqual(['Two is here.', 'Three.'])
    // none does: what's on it of the one from the page before, from a whole word on
    expect(said(startOn(list, () => false, at(5)))[0]).toBe('here and goes on.')
    expect(said(startOn(list, () => false, at(22)))[0]).toBe('Two is here.')
    // chosen words: their sentence, or from those words on when it began on the page before
    expect(said(startOn(list, shows(0, 1), null, at(12)))[0]).toBe('One is here and goes on.')
    const cut = startOn(list, () => false, null, at(12))
    expect(said(cut)).toEqual(['and goes on.', 'Two is here.', 'Three.'])
    expect(cut.list[0].range.toString()).toBe('and goes on.')
    expect(said(startOn(list, () => false, null))[0]).toBe('One is here and goes on.')
  })
  it('are over at a picture that ends the chapter', () => {
    const d = page('<p>One is here.</p><img alt=""/>')
    const at = d.createRange()
    at.selectNode(d.querySelector('img')!)
    expect(sentenceAt(sentencesOf(d), at)).toBe(1)
  })
})

describe('a book’s text', () => {
  it('is in passages with their chapter and place, however the chapters are cut', async () => {
    const docs = [page('<p>Before.</p>'), page('<h1 id="a">Part A</h1><p>Intro.</p><h2 id="b">Sub</h2><p>Inside.</p>'), page('<p>More of sub.</p>'), page(`<p>${'Long one here. '.repeat(200)}</p>`)]
    const toc = [{ label: ' Part A ', href: '1#a', subitems: [{ label: 'Sub', href: '1#b' }] }, { label: 'Last', href: '3' }, { label: 'Nowhere', href: '9#q' }]
    const book: Book = {
      toc,
      sections: docs.map((d, id) => ({ id, createDocument: () => d })),
      splitTOCHref: (h) => [Number(h.split('#')[0]), h.split('#')[1]],
      getTOCFragment: (d, id) => d.getElementById(id as string),
    }
    const t = await bookText(book)
    expect(t.chapters).toEqual([{ label: 'Part A', depth: 0 }, { label: 'Sub', depth: 1 }, { label: 'Last', depth: 0 }, { label: 'Nowhere', depth: 0 }])
    expect(t.passages.slice(0, 4).map((p) => [p.chapter, p.text])).toEqual([[-1, 'Before.'], [0, 'Part A\nIntro.'], [1, 'Sub\nInside.'], [1, 'More of sub.']])
    const last = t.passages.filter((p) => p.chapter === 2)
    expect(last.length).toBeGreaterThan(2)
    expect(last.map((p) => p.text).join(' ')).toBe('Long one here. '.repeat(200).trim())
    expect(t.passages.every((p) => /^epubcfi\(\/6\/\d+!/.test(p.cfi))).toBe(true)
    expect(new Set(t.passages.map((p) => p.cfi)).size).toBe(t.passages.length)
    // (numbered as the reader numbers them)
    expect(flatToc(toc).map((x) => x.item.label?.trim())).toEqual(t.chapters.map((c) => c.label))
  })
})

describe('reading aloud', () => {
  type U = { text: string; voice?: SpeechSynthesisVoice; rate: number; onend?: () => void; onstart?: () => void; onerror?: (e: { error: string }) => void }
  let said: U[] = []
  const voice = (name: string, lang: string, localService: boolean) => ({ name, voiceURI: name, lang, localService, default: false }) as SpeechSynthesisVoice
  let voices: SpeechSynthesisVoice[] = []
  const shown: (string | null)[] = []
  const states: AloudState[] = []
  const speech: boolean[] = []
  const problems: string[] = []
  const line = (text: string): Sentence => ({ text, range: document.createRange(), lang: 'en', rest: () => null })
  const make = (chapters: Sentence[][], local = false) =>
    new ReadAloud({ onSpeech: (s) => speech.push(s), next: async () => chapters.shift() ?? null, show: (s) => shown.push(s?.text ?? null), onState: (s) => states.push(s), onProblem: (w) => problems.push(w), local: () => local })
  const end = async () => {
    said.at(-1)!.onend?.()
    await Promise.resolve()
    await new Promise((r) => setTimeout(r))
  }
  beforeEach(() => {
    localStorage.clear()
    said = []
    speech.length = shown.length = states.length = problems.length = 0
    voices = [voice('Online', 'en-US', false), voice('Here', 'en-GB', true)]
    vi.stubGlobal('speechSynthesis', { getVoices: () => voices, speak: (u: U) => said.push(u), cancel: vi.fn(), speaking: false, pending: false })
    vi.stubGlobal('SpeechSynthesisUtterance', class { rate = 1; constructor(public text: string) {} })
  })
  afterEach(() => void vi.unstubAllGlobals())

  it('goes from sentence to sentence, past a page of pictures, to the end of the book', async () => {
    const r = make([[], [line('Three')]])
    r.play([line('One'), line('Two')], 0)
    await end()
    await end()
    expect(said.map((u) => u.text)).toEqual(['One', 'Two', 'Three'])
    await end()
    expect(states).toEqual(['playing', 'off'])
    expect(shown).toEqual(['One', 'Two', 'Three', null])
  })
  it('pauses at once and goes on from the same sentence', async () => {
    const r = make([])
    r.play([line('One'), line('Two')], 1)
    const late = said[0]
    r.pause()
    late.onend?.()
    expect(said).toHaveLength(1)
    r.resume()
    expect(said.map((u) => u.text)).toEqual(['Two', 'Two'])
    r.pause()
    r.move([line('Elsewhere')], 0)
    expect(said).toHaveLength(2)
    r.resume()
    expect(said.at(-1)!.text).toBe('Elsewhere')
    r.stop()
  })
  it('waits at its sentence when a call or the car going away stops the voice, also between two', async () => {
    const voice = Object.assign(new EventTarget(), { getVoices: () => voices, speak: (u: U) => said.push(u), cancel: vi.fn(), speaking: false, pending: false })
    vi.stubGlobal('speechSynthesis', voice)
    const r = make([[line('Three')]])
    r.play([line('One'), line('Two')], 1)
    voice.dispatchEvent(new Event('stopped'))
    expect([r.state, problems]).toEqual(['paused', []])
    r.resume()
    expect(said.map((u) => u.text)).toEqual(['Two', 'Two'])
    // (while the next chapter opens)
    said.at(-1)!.onend?.()
    voice.dispatchEvent(new Event('stopped'))
    await new Promise((f) => setTimeout(f))
    expect(said).toHaveLength(2)
    expect([r.state, shown.at(-1)]).toEqual(['paused', 'Three'])
    r.stop()
  })
  it('goes on to the next chapter once, whatever is pressed while that opens', async () => {
    const r = make([[line('Two')], [line('Three')]])
    r.play([line('One')], 0)
    said[0].onend?.()
    r.pause()
    r.skip(1)
    r.resume()
    r.setRate(1)
    r.pause()
    await new Promise((f) => setTimeout(f))
    expect(shown.at(-1)).toBe('Two')
    r.resume()
    expect(said.map((u) => u.text)).toEqual(['One', 'Two'])
    r.stop()
  })
  it('asks again when a voice never begins, then says so', () => {
    vi.useFakeTimers()
    const r = make([])
    r.play([line('One')], 0)
    vi.advanceTimersByTime(4100)
    expect(said.map((u) => u.text)).toEqual(['One', 'One'])
    expect(problems).toEqual([])
    vi.advanceTimersByTime(4100)
    expect(problems[0]).toMatch(/didn’t start/)
    expect(r.state).toBe('off')
    // one that did begin is left alone, however long it takes
    r.play([line('Two')], 0)
    said.at(-1)!.onstart?.()
    expect(speech.at(-1)).toBe(true)
    vi.advanceTimersByTime(60000)
    expect(said).toHaveLength(3)
    expect(r.state).toBe('playing')
    r.stop()
    vi.useRealTimers()
  })
  describe('in Safari', () => {
    /** drops what's said right after a cancel, and refuses to begin outside a tap until it has spoken once */
    const safari = async () => {
      vi.resetModules()
      const { ReadAloud: Fresh } = await import('./readAloud')
      const v = { tap: false, free: false, cancelled: -1000, cancels: 0, heard: [] as string[] }
      vi.stubGlobal('speechSynthesis', {
        getVoices: () => voices,
        speaking: false,
        pending: false,
        cancel: () => ((v.cancelled = performance.now()), v.cancels++),
        speak: (u: U) => {
          if (!v.tap && !v.free) return u.onerror?.({ error: 'not-allowed' })
          v.free = true
          if (performance.now() - v.cancelled < 50) return
          v.heard.push(u.text)
          said.push(u)
          u.onstart?.()
        },
      })
      const tap = (f: () => void) => {
        v.tap = true
        f()
        v.tap = false
      }
      const reader = (chapters: Sentence[][]) => new Fresh({ next: async () => chapters.shift() ?? null, show: () => undefined, onState: (s) => states.push(s), onProblem: (w) => problems.push(w), local: () => false })
      return { v, tap, reader }
    }
    it('the first sentence is said in the tap, with nothing cancelled before it', async () => {
      const { v, tap, reader } = await safari()
      const r = reader([])
      tap(() => r.play([line('One'), line('Two')], 0))
      expect(v.heard).toEqual(['One'])
      await end()
      expect(v.heard).toEqual(['One', 'Two'])
      expect(v.cancels).toBe(0)
      r.stop()
      expect(v.cancels).toBe(1)
    })
    it('begun on a page of pictures, it still may speak once the next chapter is there', async () => {
      const { v, tap, reader } = await safari()
      const r = reader([[], [line('Two')]])
      tap(() => r.play([], 0))
      await new Promise((f) => setTimeout(f))
      expect(v.heard).toEqual(['.', 'Two'])
      expect(v.cancels).toBe(0)
      expect(problems).toEqual([])
      r.stop()
    })
    it('another book cut off, the next one waits a moment and is heard', async () => {
      const { v, tap, reader } = await safari()
      const [a, b] = [reader([]), reader([])]
      tap(() => a.play([line('A')], 0))
      tap(() => b.play([line('B')], 0))
      await new Promise((f) => setTimeout(f, 90))
      expect(v.heard).toEqual(['A', 'B'])
      b.stop()
    })
    it('refused, it waits and says what to do', async () => {
      const { v, tap, reader } = await safari()
      const r = reader([])
      r.play([line('One')], 0)
      expect(states).toEqual(['playing', 'paused'])
      expect(problems[0]).toMatch(/Tap play/)
      tap(() => r.resume())
      expect(v.heard).toEqual(['One'])
      r.stop()
    })
  })
  it('one book at a time', () => {
    const [a, b] = [make([]), make([])]
    a.play([line('A')], 0)
    b.play([line('B')], 0)
    expect([a.state, b.state]).toEqual(['off', 'playing'])
    b.stop()
  })
  it('only a voice on this device for an encrypted folder, else none', () => {
    vi.useFakeTimers()
    voices[0] = { ...voices[0], default: true }
    localStorage.setItem('nodaro.readAloud', JSON.stringify({ voices: { en: 'Online' } }))
    expect(voiceFor('en-US', false)?.name).toBe('Online')
    expect(voiceFor('en-US', true)?.name).toBe('Here')
    voices = [voices[0]]
    make([], true).play([line('Secret')], 0)
    vi.advanceTimersByTime(5000)
    expect(said.map((u) => u.text)).not.toContain('Secret')
    expect(problems[0]).toMatch(/encrypted/)
    expect(speech).not.toContain(true)
    vi.useRealTimers()
  })
})
