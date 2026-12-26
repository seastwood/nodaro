import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * Sound for reading aloud on an iPhone or iPad
 * ============================================
 *
 * There, a web page's speech plays as part of the app's own sound, which silent mode mutes: the reading
 * goes on, the page follows, and nothing is heard. An iPad has no switch that shows it's on. The app's
 * native side (SpeechAudio, in ios/App/App/SceneDelegate.swift) says it's sound to listen to, like an
 * audiobook, for as long as something is read. Safari can't do that: there you're told where to look.
 */
interface SpeechAudioPlugin {
  begin(): Promise<void>
  end(): Promise<void>
}
const SpeechAudio = registerPlugin<SpeechAudioPlugin>('SpeechAudio')
const native = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SpeechAudio')

export function speechAudio(on: boolean) {
  if (native()) void (on ? SpeechAudio.begin() : SpeechAudio.end()).catch(() => undefined)
}

/** An iPhone or iPad (which says it's a Mac) where silent mode can't be got round: in a browser. */
export const silentModeMutes = () => !native() && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
