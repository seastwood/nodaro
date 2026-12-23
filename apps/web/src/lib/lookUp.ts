import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * iOS app: "Look up" a word in Apple's dictionary, the panel text selection has everywhere on
 * iPhone and iPad (DictionaryPlugin in ios/App/App/SceneDelegate.swift). Older builds of the app,
 * and browsers, don't have it.
 */
interface DictionaryPlugin {
  /** the box (CSS px) is where the panel points to on iPad */
  lookUp(options: { text: string; x: number; y: number; w: number; h: number }): Promise<void>
}
const Dictionary = registerPlugin<DictionaryPlugin>('Dictionary')

export const canLookUp = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Dictionary')

export const lookUp = (text: string, at: DOMRect) => Dictionary.lookUp({ text, x: at.x, y: at.y, w: at.width, h: at.height })
