import { Archive, Bell, Bot, FolderCode, Laptop, PenTool, Puzzle, RefreshCw, ScanText, ScrollText, SlidersHorizontal, type LucideIcon } from 'lucide-react'

/** The pages of Settings (kept apart, so the app can name them without loading Settings itself). */
export type SettingsTab =
  | 'general'
  | 'sync'
  | 'recognition'
  | 'pencil'
  | 'notifications'
  | 'data'
  | 'ai'
  | 'prompts'
  | 'workspace'
  | 'addons'
  | 'machines'

export interface SettingsTabInfo {
  id: SettingsTab
  label: string
  icon: LucideIcon
  blurb: string
  /** under the Advanced heading: things most people never need to touch */
  advanced?: boolean
}

export const SETTINGS_TABS: SettingsTabInfo[] = [
  {
    id: 'general',
    label: 'General',
    icon: SlidersHorizontal,
    blurb: 'How Nodaro looks and behaves on this device, and the features you use.',
  },
  {
    id: 'sync',
    label: 'Sync & devices',
    icon: RefreshCw,
    blurb: 'Where your notes are kept, your Nodaro server, its updates, and the devices that use it.',
  },
  {
    id: 'recognition',
    label: 'Handwriting & speech',
    icon: ScanText,
    blurb: 'Reading handwriting, pictures and recordings – on your server and on this device.',
  },
  {
    id: 'pencil',
    label: 'Pencil & drawing',
    icon: PenTool,
    blurb: 'Apple Pencil, pen pressure, finger drawing and shapes.',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    icon: Bell,
    blurb: 'Reminders, notifications, your calendar feed and the weekly digest.',
  },
  {
    id: 'data',
    label: 'Sharing & backups',
    icon: Archive,
    blurb: 'What’s shared with others, backups of your library, offsite copies, moving notes in and out, your file library, your Calibre library, your newspaper, and KOReader.',
  },
  {
    id: 'ai',
    label: 'AI agents',
    icon: Bot,
    blurb: 'The models your server uses, which one does what, the AI apps that may read your notes, and the skills they follow.',
    advanced: true,
  },
  {
    id: 'prompts',
    label: 'Prompts',
    icon: ScrollText,
    blurb: 'What the AI is told for each kind of job – change it, or put it back to the default.',
    advanced: true,
  },
  {
    id: 'workspace',
    label: 'Workspace',
    icon: FolderCode,
    blurb: 'The terminal on your server, the workspace for your projects’ code, and Automations.',
    advanced: true,
  },
  {
    id: 'addons',
    label: 'Add-ons',
    icon: Puzzle,
    blurb: 'Programs your server uses beside Nodaro, like Sculta for 3D models.',
    advanced: true,
  },
  {
    id: 'machines',
    label: 'Computers',
    icon: Laptop,
    blurb: 'Other computers your projects can be on, like your MacBook, reached over SSH.',
    advanced: true,
  },
]

/**
 * What Settings search finds: a section (its heading, as shown) on a page, and other words
 * people may type for it. Opening a result goes to the page and scrolls to the heading.
 */
export interface SettingsEntry {
  tab: SettingsTab
  /** the section's heading text (h3/h4) on that page; none: the page itself */
  title?: string
  keywords: string
}

export const SETTINGS_ENTRIES: SettingsEntry[] = [
  { tab: 'general', title: 'Appearance', keywords: 'theme dark light mode colour color accent background gold font size look note width ask chat side left right handed text size larger accessibility' },
  { tab: 'general', title: 'Controller & keyboard', keywords: 'gamepad joystick xbox playstation nintendo 8bitdo buttons shortcuts keys accessibility page turner' },
  { tab: 'general', title: 'Features', keywords: 'turn off hide disable meetings recipes 3d models flash cards trackers chat workspace' },
  { tab: 'general', title: 'Flash cards', keywords: 'study remember repeat how often spaced repetition fsrs anki schedule timing interval retention' },
  { tab: 'general', title: 'Bottom bar', keywords: 'phone navbar navigation tab bar toolbar customize customise order places calendar books today folder chats workspace hide' },
  { tab: 'general', title: 'Help', keywords: 'tips tour guide what can my server do welcome getting started how' },
  { tab: 'sync', title: 'Where your notes are kept', keywords: 'local server icloud storage tier offline' },
  { tab: 'sync', title: 'Sync server', keywords: 'connect address url token disconnect login nodaro_token' },
  { tab: 'sync', title: 'Address for links', keywords: 'domain ip url copy link note web address change calendar' },
  { tab: 'sync', title: 'Updates', keywords: 'version update upgrade automatic ci release' },
  { tab: 'sync', title: 'Devices', keywords: 'phone ipad mac signed in sessions remove' },
  { tab: 'recognition', keywords: 'ocr handwriting recognition read automatically transcription whisper audio recordings speaker labels voices your words vocabulary' },
  { tab: 'recognition', title: 'Handwriting recognition on this device', keywords: 'apple ocr convert to text on-device background searchable' },
  { tab: 'recognition', title: 'Audio transcription on this device', keywords: 'apple speech transcribe dictation' },
  { tab: 'pencil', title: 'Apple Pencil & drawing', keywords: 'finger draw scribble ink toolbar shapes snap smooth smoothing straighten steady lines exact natural double-tap squeeze pressure sensitivity tilt angle lean shade shading barrel roll flat tip thickness paper lines' },
  { tab: 'notifications', title: 'Reminders', keywords: 'due date remind alarm' },
  { tab: 'notifications', title: 'Notifications', keywords: 'push alerts sound' },
  { tab: 'notifications', title: 'Calendar & weekly digest', keywords: 'ics feed email summary week' },
  { tab: 'data', title: 'Shared with others', keywords: 'share link people collaborate public' },
  { tab: 'data', title: 'Backups', keywords: 'backup restore nightly offsite copy s3 snapshot' },
  { tab: 'data', title: 'Export & import', keywords: 'export import zip markdown move download' },
  { tab: 'data', title: 'Newspaper', keywords: 'news rss atom feeds feed blogs articles daily paper magazine subscribe opml youtube' },
  { tab: 'data', title: 'KOReader', keywords: 'koreader download opds catalogue kindle kobo pocketbook e-reader ereader books reading progress sync kosync place' },
  { tab: 'data', title: 'Calibre library', keywords: 'calibre books ebooks epub opds catalogue calibre-web reader import' },
  { tab: 'ai', keywords: 'models ollama openai anthropic claude llm agent which agent does what api key' },
  { tab: 'ai', title: 'AI apps that read your notes', keywords: 'mcp claude code claude desktop connector key permission' },
  { tab: 'ai', title: 'Skills', keywords: 'skill skills skill.md github plugins superpowers how-to steps instructions claude add import' },
  { tab: 'ai', title: 'Test models on your handwriting', keywords: 'benchmark test bench compare' },
  { tab: 'prompts', keywords: 'system prompt instructions ai told default' },
  { tab: 'workspace', title: 'Terminal', keywords: 'shell ssh console workspace projects code git password' },
  { tab: 'workspace', keywords: 'automations scheduled claude runs ready for ai' },
  { tab: 'addons', title: 'Add-ons', keywords: 'sculta 3d install programs' },
  { tab: 'machines', keywords: 'computers macbook ssh remote machine laptop tailscale wireguard' },
]

/** Settings search: the entries that match every word typed, best (heading, then page name matches) first. */
export function searchSettings(query: string): SettingsEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const label = (e: SettingsEntry) => SETTINGS_TABS.find((t) => t.id === e.tab)?.label ?? ''
  const scored: { e: SettingsEntry; score: number }[] = []
  for (const e of SETTINGS_ENTRIES) {
    const title = (e.title ?? '').toLowerCase()
    const page = label(e).toLowerCase()
    const all = `${title} ${page} ${e.keywords}`.toLowerCase()
    if (!words.every((w) => all.includes(w))) continue
    // a word in the section's heading counts most, then in the page's name
    scored.push({ e, score: words.reduce((n, w) => n + (title.includes(w) ? 2 : page.includes(w) ? 1 : 0), 0) })
  }
  return scored.sort((a, b) => b.score - a.score).map((x) => x.e)
}
