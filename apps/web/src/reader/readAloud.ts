import { speechAudio } from '../lib/speechAudio'
import { safeLocalGet, safeLocalSet } from '../lib/store'
import { synth } from '../lib/voice'
import { blocksOf, sentenceSpans } from './words'

/**
 * Reading a book aloud
 * ====================
 *
 * With the voices the device has (`speechSynthesis`, or the iPhone and iPad app's own: `lib/voice.ts`): free, and mostly offline. A sentence at a time,
 * so the page can follow and outline what's being said, and so a pause can stop at once and go on from
 * the start of that sentence (the browsers' own pause doesn't work on Android).
 */

export interface Sentence {
  text: string
  range: Range
  lang: string
  /** what's left of it from a place on the page on; null when that's nothing. `whole`: not from the middle of a word */
  rest: (at: Range, whole?: boolean) => Sentence | null
}

/** Chrome's online voices stop after some 15 seconds: longer sentences are said in parts. */
const LONGEST = 220

/** What there is to say in a chapter. `lang`: the book's, where a chapter doesn't say. */
export function sentencesOf(doc: Document, lang = ''): Sentence[] {
  const langOf = (el: Element) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const l = e.getAttribute('lang') || e.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'lang')
      if (l) return l
    }
    return lang
  }
  return blocksOf(doc).flatMap((b) => {
    const l = langOf(b.el)
    const part = (from: number, to: number): Sentence => ({
      text: b.text.slice(from, to),
      range: b.range(from, to),
      lang: l,
      rest: (at, whole) => {
        const i = b.after(at, from, to, whole)
        return i < 0 ? null : part(i, to)
      },
    })
    return sentenceSpans(b.text, l, LONGEST)
      .map(([from, to]) => part(from, to))
      .filter((s) => /[\p{L}\p{N}]/u.test(s.text))
  })
}

/** The first sentence that starts at or after this place; `inside`: the one it's in. */
export function sentenceAt(list: Sentence[], at: Range | null | undefined, inside = false): number {
  if (!at) return 0
  let holds = -1
  let before = false
  for (const [i, s] of list.entries()) {
    if (s.range.startContainer.getRootNode() !== at.startContainer.getRootNode()) continue
    const from = s.range.compareBoundaryPoints(Range.START_TO_START, at)
    if (from >= 0) return !inside || from === 0 || holds < 0 ? i : holds
    before = true
    // (it began before: does it reach here?)
    if (s.range.comparePoint(at.startContainer, at.startOffset) === 0) holds = i
  }
  // (after the last one, at a picture that ends the chapter: past the end, so on to the next chapter)
  return holds >= 0 ? holds : before ? list.length : 0
}

/**
 * Where to start, so that the page you're looking at stays: the sentence with the chosen words, or the first one that
 * starts on the page. One that began on the page before is said from here on. `top`: where the page starts.
 */
export function startOn(list: Sentence[], inSight: (r: Range) => boolean, top: Range | null | undefined, chosen?: Range | null): { list: Sentence[]; at: number } {
  if (!chosen) {
    const at = list.findIndex((s) => inSight(s.range))
    if (at >= 0) return { list, at }
  }
  const from = chosen ?? top
  const at = sentenceAt(list, from, true)
  const s = list[at]
  if (!from || !s || inSight(s.range)) return { list, at }
  const rest = s.range.startContainer.getRootNode() === from.startContainer.getRootNode() ? s.rest(from, !chosen) : null
  // (only its last letters are on this page: the next one)
  return rest ? { list: list.map((x, i) => (i === at ? rest : x)), at } : { list, at: Math.min(at + 1, list.length) }
}

// --- voices --------------------------------------------------------------------

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window
const primary = (l: string) => l.toLowerCase().split(/[-_]/)[0]

const KEPT = 'nodaro.readAloud'
interface Kept {
  rate?: number
  /** the voice chosen for each language */
  voices?: Record<string, string>
}
const kept = () => safeLocalGet<Kept>(KEPT, {})
export const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2]

/** The voices for a language. `local`: only those that work on this device, for text that mustn't leave it. */
export const voicesFor = (lang: string, local: boolean): SpeechSynthesisVoice[] => (canSpeak() ? synth().getVoices() : []).filter((v) => (!lang || primary(v.lang) === primary(lang)) && (!local || v.localService))

/** The one to use: the one you chose, else one on the device, in the book's own kind of the language. */
export function voiceFor(lang: string, local: boolean): SpeechSynthesisVoice | null {
  const all = voicesFor(lang, local)
  const chosen = kept().voices?.[primary(lang)]
  const same = (v: SpeechSynthesisVoice) => v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase()
  const score = (v: SpeechSynthesisVoice) => (v.voiceURI === chosen ? 100 : 0) + (v.localService ? 4 : 0) + (same(v) ? 2 : 0) + (v.default ? 1 : 0)
  return [...all].sort((a, b) => score(b) - score(a))[0] ?? null
}

// --- the reader --------------------------------------------------------------------

export type AloudState = 'off' | 'playing' | 'paused'
export interface AloudPage {
  /** the next chapter's sentences, turned to; null at the end of the book */
  next: () => Promise<Sentence[] | null>
  /** show what's being said (null: nothing any more) */
  show: (s: Sentence | null) => void
  onSpeech?: (playing: boolean) => void
  onState: (s: AloudState) => void
  onProblem: (why: string) => void
  /** only voices that work on this device */
  local: () => boolean
}

/**
 * Safari only lets a page speak from a tap, until it has spoken once (the iPhone and iPad app doesn't mind).
 * `heard`: it has.
 */
let heard = false
/** a word without sound, said only to get that leave: what comes after it can wait its turn */
let silent: SpeechSynthesisUtterance | null = null

/** one book at a time */
let speaking: ReadAloud | null = null
/** a call, or the car or headphones went away (the app says so): it waits at its sentence */
const waits = () => speaking?.pause()

export class ReadAloud {
  state: AloudState = 'off'
  private list: Sentence[] = []
  private at = 0
  /** what an utterance has to be of to count: anything after a pause or a skip is too late */
  private turn = 0
  /** the next chapter is on its way: a pause or another speed doesn't stop that, going elsewhere does */
  private coming: object | null = null
  private timers = new Set<ReturnType<typeof setTimeout>>()
  /** asked for and not over yet (kept: Chrome forgets to say when one ends that nothing points to) */
  private saying: SpeechSynthesisUtterance | null = null
  constructor(private page: AloudPage) {
    // (Chrome only looks for its voices once asked)
    if (!canSpeak()) return
    synth().getVoices()
    synth().addEventListener?.('stopped', waits)
  }

  get lang() {
    return this.list[this.at]?.lang ?? ''
  }

  /** Read from here. On an iPhone it has to come from a tap. */
  play(list: Sentence[], at: number) {
    const other = speaking !== this && speaking?.state === 'playing'
    if (speaking && speaking !== this) speaking.stop()
    speaking = this
    this.coming = null
    this.list = list
    this.at = at
    this.fromTap(other)
  }
  /** Somewhere else in the book: on from there. */
  move(list: Sentence[], at: number) {
    if (this.state === 'off') return
    this.coming = null
    this.list = list
    this.at = at
    if (this.state === 'playing') this.say()
    else this.page.show(list[at] ?? null)
  }
  pause() {
    if (this.state !== 'playing') return
    this.hush()
    this.set('paused')
  }
  resume() {
    if (this.state !== 'paused') return
    this.fromTap()
  }
  /** a sentence back or on */
  skip(by: 1 | -1) {
    if (this.coming) return
    this.move(this.list, Math.max(0, Math.min(this.list.length, this.at + by)))
  }
  stop() {
    if (this.state === 'off') return
    this.hush()
    this.coming = null
    this.list = []
    if (speaking === this) speaking = null
    this.page.show(null)
    this.set('off')
  }

  setRate(rate: number) {
    safeLocalSet(KEPT, { ...kept(), rate })
    if (this.state === 'playing') this.say()
  }
  setVoice(uri: string) {
    const k = kept()
    safeLocalSet(KEPT, { ...k, voices: { ...k.voices, [primary(this.lang)]: uri } })
    if (this.state === 'playing') this.say()
  }
  static rate = () => (RATES.includes(kept().rate ?? 1) ? (kept().rate ?? 1) : 1)

  private set(s: AloudState) {
    this.state = s
    speechAudio(s === 'playing')
    this.page.onState(s)
  }
  /** Say it now, in the tap. When it has to wait for something, a silent word gets the leave to speak meanwhile. */
  private fromTap(cut = false) {
    this.set('playing')
    if (this.say(false, false, cut) || heard || this.state !== 'playing') return
    const u = (silent = new SpeechSynthesisUtterance('.'))
    u.volume = 0
    u.onstart = () => (heard = true)
    u.onend = u.onerror = () => {
      if (silent === u) silent = null
    }
    synth().speak(u)
  }
  /** Stop what's being said. True: there was something. (Safari can drop what's said after a cancel, also a needless one.) */
  private hush(): boolean {
    if (this.saying) this.page.onSpeech?.(false)
    const busy = Boolean(this.saying) || (!silent && (synth().speaking || synth().pending))
    this.turn++
    for (const t of this.timers) clearTimeout(t)
    this.timers.clear()
    this.saying = null
    if (busy) {
      silent = null
      synth().cancel()
    }
    return busy
  }
  private fail(why: string) {
    this.stop()
    this.page.onProblem(why)
  }
  private later(f: () => void, ms: number) {
    const turn = this.turn
    const t = setTimeout(() => {
      this.timers.delete(t)
      if (turn === this.turn) f()
    }, ms)
    this.timers.add(t)
  }

  /** `waited`: for the voices to load. `again`: it was asked before, and the voice never began. `cut`: another book was just cut off. True: said at once. */
  private say(waited = false, again = false, cut = false): boolean {
    const busy = this.hush() || cut
    const turn = this.turn
    const s = this.list[this.at]
    if (!s) {
      void this.nextChapter()
      return false
    }
    this.page.show(s)
    const local = this.page.local()
    const voice = voiceFor(s.lang, local)
    // the voices can still be loading; and a voice that isn't on the device never gets this text
    if (!voice && local) {
      if (!waited) this.later(() => this.say(true), 1500)
      else this.fail('This book is in an encrypted folder, so only a voice kept on this device may read it, and there’s none for its language.')
      return false
    }
    const u = new SpeechSynthesisUtterance(s.text)
    if (voice) u.voice = voice
    u.lang = voice?.lang || s.lang
    u.rate = ReadAloud.rate()
    let started = false
    u.onstart = () => {
      if (turn !== this.turn) return
      started = heard = true
      this.page.onSpeech?.(true)
    }
    u.onend = () => {
      if (turn !== this.turn) return
      heard = true
      this.page.onSpeech?.(false)
      this.saying = null
      this.at++
      this.say()
    }
    u.onerror = (e) => {
      if (turn !== this.turn) return
      this.page.onSpeech?.(false)
      this.saying = null
      if (e.error === 'not-allowed') {
        this.pause()
        return this.page.onProblem('Tap play to go on reading aloud')
      }
      this.fail(e.error === 'network' ? 'That voice needs the internet: choose another, or try again when you’re online.' : 'This device couldn’t read that aloud.')
    }
    this.saying = u
    // (said right after a cancel, some browsers drop it)
    if (busy) this.later(() => synth().speak(u), 60)
    else synth().speak(u)
    // (refused on the spot)
    if (turn !== this.turn) return true
    this.later(() => {
      if (started) return
      if (!synth().getVoices().length) return this.fail('This device has no voices to read with. You can add them in its settings.')
      // (stuck, or a voice that isn't all there: asking anew often helps)
      if (!again) return void this.say(waited, true)
      this.fail('The voice didn’t start. Choose another voice, or close Nodaro and open it again.')
      // (an online voice has to be fetched first)
    }, voice?.localService === false ? 10000 : 4000)
    return !busy
  }

  private async nextChapter() {
    if (this.coming) return
    const mine = (this.coming = {})
    // (a page with only a picture has nothing to say)
    for (;;) {
      const list = await this.page.next().catch(() => null)
      if (mine !== this.coming) return
      if (!list) {
        this.stop()
        return this.page.onProblem('That’s the end of the book')
      }
      if (!list.length) continue
      this.coming = null
      this.list = list
      this.at = 0
      if (this.state === 'playing') this.say()
      else this.page.show(list[0])
      return
    }
  }
}
