import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * Sound for reading aloud on an iPhone or iPad
 * ============================================
 *
 * There, speech plays as part of the app's own sound (see voice.ts), which silent mode mutes: the reading
 * goes on, the page follows, and nothing is heard. An iPad has no switch that shows it's on. The app's
 * native side (SpeechAudio, in ios/App/App/SceneDelegate.swift) says it's sound to listen to, like an
 * audiobook, for as long as something is read. In Safari the page can only ask for that (`audioSession`),
 * which isn't sure to count for speech: there you're also told where to look.
 */
interface SpeechAudioPlugin {
  begin(): Promise<void>
  end(): Promise<void>
}
const SpeechAudio = registerPlugin<SpeechAudioPlugin>('SpeechAudio')
const native = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SpeechAudio')

let reading = false
let recording = false

export function speechAudio(on: boolean) {
  if (native()) return void (on ? SpeechAudio.begin() : SpeechAudio.end()).catch(() => undefined)
  reading = on
  webSession()
}

/** The browser's microphone is about to be used, or no longer: sound only to listen to would cut it off. */
export function microphoneInUse(on: boolean) {
  recording = on
  webSession()
}

/** what the page's sound was for before the reading; null: it's as it was */
let before: string | null = null
function webSession() {
  const session = (navigator as { audioSession?: { type: string } }).audioSession
  if (!session || native()) return
  const listen = reading && !recording
  if (listen === (before !== null)) return
  try {
    if (listen) {
      const was = session.type
      session.type = 'playback'
      before = was
    } else {
      session.type = before!
      before = null
    }
  } catch {
    /* it's only a wish */
  }
}

/** An iPhone or iPad (which says it's a Mac) where silent mode may mute it: in a browser. */
export const silentModeMutes = () => !native() && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
