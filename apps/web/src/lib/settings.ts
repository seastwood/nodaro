import { Store, safeLocalGet, safeLocalSet, useStore } from './store'
import type { PenPressure } from '@nodaro/core'
import type { PadSettings } from './controller'

export type PencilInTextMode = 'draw' | 'scribble'
export type Theme = 'system' | 'light' | 'dark'
/** the colours when the app is dark: Recon Dark (warm, yellow – the original look) or Nodaro Dark (navy and gold, like the app icon) */
export type DarkTheme = 'recon' | 'nodaro'
export const DARK_THEMES: { id: DarkTheme; label: string }[] = [
  { id: 'recon', label: 'Recon Dark' },
  { id: 'nodaro', label: 'Nodaro Dark' },
]

/** text on a colour (#rrggbb): the theme's near-black, or white on one dark enough for white to read better */
function textOn(color: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.2 ? '#ffffff' : '#1c1c1e'
}

/** the accent variables for a colour of your own: a darker shade for text on light, a lighter one on dark */
export function accentVars(color: string, dark: boolean): Record<string, string> {
  const text = dark ? `color-mix(in srgb, ${color} 72%, white)` : `color-mix(in srgb, ${color} 62%, black)`
  return {
    '--accent': color,
    '--accent-text': text,
    '--on-accent': textOn(color),
    '--active': `color-mix(in srgb, ${color} ${dark ? 24 : 28}%, var(--panel))`,
    '--blue': text,
    '--ws-link': `color-mix(in srgb, ${color} 70%, white)`,
    'accent-color': color,
  }
}

export type { PenPressure }
export type DrawingPaper = 'dots' | 'lines' | 'grid' | 'none'

export type NoteWidth = 'readable' | 'wide' | 'full'
/** which side of the note the Ask chat sits on (big screens; phones always slide it in from the right) */
export type AskSide = 'right' | 'left'

export interface Settings {
  /** base URL of the self-hosted server, e.g. https://notes.example.com */
  serverUrl: string
  token: string
  /** let fingers draw too (otherwise only Apple Pencil / mouse draws) */
  fingerDrawing: boolean
  /** what the Apple Pencil does when it touches typed text */
  pencilInText: PencilInTextMode
  theme: Theme
  slashMenu?: boolean
  /** which dark theme, when the app is dark */
  darkTheme: DarkTheme
  /** your own accent colour (#rrggbb) for icons, links, buttons and highlights; unset: the theme's own */
  accentColor?: string
  /** your own background colour (#rrggbb): pale in light mode, deep in dark (lib/background.ts); unset: the theme's own */
  backgroundColor?: string
  /** iOS app: recognise handwriting with Apple's on-device recognizer */
  deviceOcr: boolean
  /** "Convert to text": Apple's recognizer first (server models if it finds nothing), or the server's models first (Apple when offline or they fail) */
  ocrFirst?: 'device' | 'server'
  /** …and then polish it with the server's clean-up agents when online */
  deviceOcrCleanup: boolean
  /** iOS app: quietly recognise drawings for search (never changes the note) */
  backgroundOcr: boolean
  /** iOS app: transcribe recordings with Apple's on-device speech recognition */
  deviceSpeech: boolean
  /** a note's drawing toolbar at the bottom: hidden once Apple Pencil is used (its squeeze / double-tap opens the tools), or always shown */
  inkToolbar?: 'pencil-hidden' | 'always'
  /** the background of a drawing: dots while it's open (the default), ruled lines, squares, or plain */
  drawingPaper?: DrawingPaper
  /** how much Apple Pencil pressure changes the line's width (new ink only); unset: normal */
  penPressure?: PenPressure
  /** a leaning pencil shades with the side of its lead (new ink only); unset: on */
  tiltShading?: boolean
  /** how dark it shades, 0 to 1 (new ink only); unset: core's SHADE */
  shadeLevel?: number
  /** the marker and highlighter have a flat tip that turns as an Apple Pencil Pro is rolled (new ink only); unset: on */
  rollTip?: boolean
  /** even out shakes, pressure and the ends of lines (new ink only); unset: ink is drawn exactly as written */
  smoothInk?: boolean
  /** a canvas draws the line on to where the Pencil is about to be, to hide the screen's delay; unset: only where it has been */
  inkAhead?: boolean
  /** hold the pen still at the end of a stroke to snap it to a clean shape; unset: off */
  shapeSnap?: boolean
  /** ticking a checklist item moves it below the unticked ones (unticking moves it back up) */
  sortChecked?: boolean
  /** to-do items shown as rounded boxes to write in (the default), or as plain lines */
  checklistStyle?: 'bubbles' | 'plain'
  /** how wide a note's text may run: readable (the default, ~820px), wide (~1200px) or the whole pane */
  noteWidth?: NoteWidth
  /** how large a note's text is, in percent (lib/textSize.ts); unset: 100 */
  textSize?: number
  /** a game controller: off, its scrolling speed, and buttons of your own choice (lib/controller.ts) */
  controller?: PadSettings
  /** the Ask chat beside the note: on its right (the default) or its left, handy for writing right-handed */
  askSide?: AskSide
  /** a notification when a job started on this device finishes while the app isn't on screen */
  jobNotifications?: boolean
  /** iOS app: notifications from the server through Apple (push) */
  pushNotifications?: boolean
  /** this device's push token, as last given to the server */
  pushToken?: string
  /** iOS app: a notification at 9:00 on the day a checklist item is due */
  dueReminders?: boolean
  /** iOS app: a daily backup to iCloud Drive (icloudBackup.ts) */
  icloudBackup?: boolean
  /** troubleshooting: log typing/Scribble events to the console (Xcode shows them) */
  debugInput?: boolean
  /** settings format version, for one-off migrations */
  version?: number
}

const KEY = 'nodaro.settings'

function isPhone(): boolean {
  if (typeof matchMedia === 'undefined' || typeof screen === 'undefined') return false
  return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600
}

function defaults(): Settings {
  // When the web app is served by the Nodaro server itself, sync with it.
  const sameOrigin =
    typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && !import.meta.env.DEV ? location.origin : ''
  return {
    serverUrl: sameOrigin,
    token: '',
    // phones have no Pencil: draw with a finger there; on iPad/computer fingers scroll
    fingerDrawing: isPhone(),
    pencilInText: 'scribble',
    theme: 'system',
    darkTheme: 'recon',
    deviceOcr: true,
    deviceOcrCleanup: false,
    backgroundOcr: true,
    deviceSpeech: true,
  }
}

const SETTINGS_VERSION = 2

function load(): Settings {
  const s = safeLocalGet(KEY, defaults())
  // v2: Scribble became the default for Pencil writing on typed text
  // (handwriting there becomes text; drawings stay ink).
  if ((s.version ?? 1) < 2) s.pencilInText = 'scribble'
  s.version = SETTINGS_VERSION
  return s
}

export const settings = new Store<Settings>(load())
safeLocalSet(KEY, settings.get())
settings.subscribe(() => safeLocalSet(KEY, settings.get()))

export const useSettings = <S,>(select: (s: Settings) => S) => useStore(settings, select)

export const isSyncConfigured = () => {
  const s = settings.get()
  return Boolean(s.serverUrl && s.token)
}

export function apiUrl(path: string): string {
  return settings.get().serverUrl.replace(/\/$/, '') + path
}

export function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${settings.get().token}` }
}

export function syncUrl(): string {
  return settings.get().serverUrl.replace(/\/$/, '').replace(/^http/, 'ws') + '/sync'
}
