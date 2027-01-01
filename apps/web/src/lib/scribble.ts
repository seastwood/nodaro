import { Capacitor, registerPlugin } from '@capacitor/core'
import { settings } from './settings'
import { inkUi } from '../drawing/toolState'

// (on its own: the app has it from the start, and deviceOcr.ts is large)
interface ScribblePlugin {
  setEnabled(options: { enabled: boolean }): Promise<void>
}
const Scribble = registerPlugin<ScribblePlugin>('Scribble')

/**
 * iOS app: iPadOS Scribble (Pencil writing over text becomes typed text)
 * follows the "When the Pencil touches typed text" setting. With "Use
 * Scribble", it works in the text but is switched off while a drawing is
 * being edited, so writing in the drawing stays ink. Tapping back into the
 * text (or Done) ends the drawing and Scribble works again.
 */
export function syncScribbleSetting() {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('Scribble')) return
  let last: boolean | null = null
  const apply = () => {
    const enabled = settings.get().pencilInText === 'scribble' && !inkUi.get().activeDrawing
    if (enabled === last) return
    last = enabled
    Scribble.setEnabled({ enabled }).catch(() => undefined)
  }
  apply()
  settings.subscribe(apply)
  inkUi.subscribe(apply)
}
