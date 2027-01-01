import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/**
 * The voice that reads aloud
 * ==========================
 *
 * In a browser that's its own `speechSynthesis`. On an iPhone or iPad, WebKit speaks on a sound session apart from the
 * app's, one that mixes with other sound, like a spoken direction: a car (CarPlay) needn't play that. So the app
 * speaks by itself there (SpeechVoice, in ios/App/App/SceneDelegate.swift), on the app's own session, which
 * `speechAudio.ts` makes one to listen to, like an audiobook's. This gives it the same shape as `speechSynthesis`.
 */
interface SpeechVoicePlugin {
  voices(): Promise<{ voices: { id: string; name: string; lang: string; default: boolean }[] }>
  speak(o: { id: number; text: string; lang: string; voice?: string; rate: number }): Promise<void>
  cancel(): Promise<void>
  addListener(name: 'said', f: (e: Said) => void): Promise<PluginListenerHandle>
}
/** `stopped`: by a call, or the car or headphones that went away; also between two sentences. An event of that name tells the reader */
interface Said {
  id: number
  what: 'start' | 'end' | 'stopped'
}
export type Synth = Pick<SpeechSynthesis, 'getVoices' | 'speak' | 'cancel' | 'speaking' | 'pending'> & Partial<Pick<SpeechSynthesis, 'addEventListener' | 'removeEventListener'>>

class AppVoice extends EventTarget {
  private voices: SpeechSynthesisVoice[] = []
  private now: SpeechSynthesisUtterance | null = null
  private id = 0
  readonly pending = false
  constructor(private plugin: SpeechVoicePlugin) {
    super()
    void plugin.addListener('said', (e) => this.said(e))
    this.load()
    // (voices can be added in the device's settings meanwhile)
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && this.load())
  }
  get speaking() {
    return Boolean(this.now)
  }
  getVoices() {
    return this.voices
  }
  /** One at a time: what's being said makes way. */
  speak(u: SpeechSynthesisUtterance) {
    this.now = u
    const id = ++this.id
    const event = (type: string) => new Event(type) as SpeechSynthesisEvent
    // (without sound: only said to get a browser's leave to speak, which the app doesn't need)
    if (u.volume === 0) {
      this.now = null
      u.onstart?.(event('start'))
      u.onend?.(event('end'))
      return
    }
    this.plugin.speak({ id, text: u.text, lang: u.lang, voice: u.voice?.voiceURI, rate: u.rate }).catch(() => this.failed(id, 'synthesis-failed'))
  }
  cancel() {
    this.now = null
    void this.plugin.cancel().catch(() => undefined)
  }
  private load() {
    this.plugin.voices().then(
      ({ voices }) => {
        this.voices = voices.map((v) => ({ voiceURI: v.id, name: v.name, lang: v.lang, default: v.default, localService: true }))
        this.dispatchEvent(new Event('voiceschanged'))
      },
      () => undefined,
    )
  }
  private said({ id, what }: Said) {
    if (what === 'stopped') {
      this.now = null
      return void this.dispatchEvent(new Event('stopped'))
    }
    const u = this.now
    if (!u || id !== this.id) return
    if (what === 'end') this.now = null
    if (what === 'start') u.onstart?.(new Event('start') as SpeechSynthesisEvent)
    else u.onend?.(new Event('end') as SpeechSynthesisEvent)
  }
  private failed(id: number, error: SpeechSynthesisErrorCode) {
    const u = this.now
    if (!u || id !== this.id) return
    this.now = null
    u.onerror?.(Object.assign(new Event('error'), { error }) as unknown as SpeechSynthesisErrorEvent)
  }
}

let app: AppVoice | null = null
/** (an app from before it had its own voice: the browser's) */
export const synth = (): Synth => (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SpeechVoice') ? (app ??= new AppVoice(registerPlugin<SpeechVoicePlugin>('SpeechVoice'))) : speechSynthesis)
