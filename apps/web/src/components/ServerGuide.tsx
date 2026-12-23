import { useState } from 'react'
import {
  Bot,
  Box,
  CalendarDays,
  ChefHat,
  ChevronRight,
  FolderCode,
  Globe,
  Layers,
  LayoutTemplate,
  MessagesSquare,
  RefreshCw,
  ScanSearch,
  Share2,
  SlidersHorizontal,
  TrendingUp,
  Users,
  X,
  type LucideIcon,
  Brush,
} from 'lucide-react'
import { runCommand, useCommands } from '../lib/commands'
import { FEATURES, featuresOff, type Feature } from '../lib/features'
import { hideGuide } from '../lib/guide'
import { isSyncConfigured } from '../lib/settings'
import { useStore } from '../lib/store'
import type { SettingsTab } from './settingsTabs'

/**
 * "Here's what your server can do"
 * ================================
 *
 * Five cards for the things most people want from a Nodaro server, and the
 * rest folded under "More it can do", so a new library still feels like a plain
 * notes app. It sits in an empty note list (until "Hide this") and opens as a
 * window from ⌘K, the tips and Settings › General › Help (lib/guide).
 *
 * A card's button runs a ⌘K command or opens a page of Settings. A card for a
 * feature that's turned off (lib/features) isn't shown.
 */
interface Card {
  id: string
  icon: LucideIcon
  title: string
  text: string
  /** run this ⌘K command (the card's button is left out while it isn't offered) */
  command?: string
  /** or open this page of Settings */
  settings?: SettingsTab
  action?: string
  feature?: Feature
  /** works without a server (the others say "needs your server" until one is connected) */
  local?: boolean
}

const MAIN: Card[] = [
  {
    id: 'sync',
    icon: RefreshCw,
    title: 'Every device, in step',
    text: 'Your phone, iPad and computer stay in sync through your server, and it backs your notes up every night.',
    settings: 'sync',
    action: 'Devices & backups',
  },
  {
    id: 'search',
    icon: ScanSearch,
    title: 'Search inside everything',
    text: 'It reads handwriting, photos, PDFs, documents and recordings, so search finds the words in all of them.',
    command: 'photo-pages',
    action: 'Import photos of pages',
  },
  {
    id: 'ask',
    icon: MessagesSquare,
    title: 'Ask your notes',
    text: 'Ask a question and get an answer from what you’ve written, with links to the notes it came from.',
    command: 'ask-chat',
    action: 'Ask a question',
    feature: 'chat',
  },
  {
    id: 'ai',
    icon: Bot,
    title: 'Hand a to-do to AI',
    text: 'Tap the robot beside a to-do to mark it Ready for AI. Your AI does it and writes back under it.',
    settings: 'ai',
    action: 'Choose your AI',
  },
  {
    id: 'meetings',
    icon: Users,
    title: 'Record a meeting',
    text: 'It records, then writes the transcript, the minutes and the action items into the note.',
    command: 'new-meeting',
    action: 'New meeting',
    feature: 'meetings',
  },
]

const MORE: Card[] = [
  { id: 'web', icon: Globe, title: 'Save a web page', text: 'A page, guide or article becomes a note you can search and mark up.', command: 'web-import', action: 'Import a page' },
  { id: 'recipes', icon: ChefHat, title: 'Recipes', text: 'Photos of a recipe card become a recipe note: scale it, make the shopping list, cook step by step.', command: 'recipe-photos', action: 'Recipe from photos', feature: 'recipes' },
  { id: 'model3d', icon: Box, title: '3D models', text: 'Describe an object in a note and your AI designs it, ready for a 3D printer.', feature: 'model3d' },
  { id: 'pictures', icon: Brush, title: 'Make pictures', text: 'Describe a picture in a note and Google Gemini or OpenAI makes it.', settings: 'ai', action: 'Choose who makes them', feature: 'pictures' },
  { id: 'flashcards', icon: Layers, title: 'Flash cards', text: 'Decks of cards to study, right in a note.', feature: 'flashcards', local: true },
  { id: 'trackers', icon: TrendingUp, title: 'Trackers', text: 'Log workouts, habits or anything else, with a graph.', feature: 'trackers', local: true },
  { id: 'digest', icon: CalendarDays, title: 'Calendar & weekly digest', text: 'Due items in your calendar app, and a summary of your week.', settings: 'notifications', action: 'Set it up' },
  { id: 'share', icon: Share2, title: 'Sharing', text: 'Share a note or a folder with someone, or as a link, read-only or to edit together.', settings: 'data', action: 'Sharing' },
  { id: 'templates', icon: LayoutTemplate, title: 'Templates', text: 'Start notes from your own templates.', command: 'templates', action: 'Templates', local: true },
  { id: 'workspace', icon: FolderCode, title: 'Workspace', text: 'Your projects’ code, terminals, git and automations, on the server.', command: 'workspace', action: 'Open it', feature: 'workspace' },
]

export function ServerGuide({ mode, onSettings, onClose }: { mode: 'inline' | 'dialog'; onSettings: (tab?: SettingsTab) => void; onClose?: () => void }) {
  const off = useStore(featuresOff, (s) => s.off)
  const commands = useCommands()
  const [more, setMore] = useState(mode === 'dialog')
  const connected = isSyncConfigured()
  const shown = (c: Card) => !c.feature || !off.includes(c.feature)
  const main = MAIN.filter(shown)
  const rest = MORE.filter(shown)

  const act = (c: Card) => {
    if (c.command) runCommand(c.command)
    else if (c.settings) onSettings(c.settings)
    onClose?.()
  }
  const card = (c: Card) => {
    const Icon = c.icon
    const can = c.command ? commands.some((x) => x.id === c.command) : !!c.settings
    return (
      <li key={c.id} className="guide-card">
        <span className="guide-icon">
          <Icon size={18} />
        </span>
        <div>
          <h4>{c.title}</h4>
          <p>{c.text}</p>
          {!connected && !c.local ? (
            <span className="guide-needs">Needs your server</span>
          ) : (
            can &&
            c.action && (
              <button className="text guide-act" onClick={() => act(c)}>
                {c.action} <ChevronRight size={14} />
              </button>
            )
          )}
        </div>
      </li>
    )
  }

  return (
    <section className={`guide guide-${mode}`} aria-label="What your server can do">
      <header className="guide-head">
        <div>
          <h3>Here’s what your server can do</h3>
          <p className="hint">
            {connected ? 'Notes work like any notes app. These are the extras, when you want them.' : 'Notes work on this device as they are. Connect your Nodaro server for these extras.'}
          </p>
        </div>
        {mode === 'dialog' ? (
          <button className="icon" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        ) : (
          <button className="text guide-hide" onClick={() => hideGuide()} title="Hide this guide (it's in ⌘K and Settings › General › Help)">
            Hide this
          </button>
        )}
      </header>
      {!connected && (
        <button className="primary guide-connect" onClick={() => (onSettings('sync'), onClose?.())}>
          Connect your server…
        </button>
      )}
      <ul className="guide-cards">{main.map(card)}</ul>
      {rest.length > 0 && (
        <>
          <button className="text guide-more" aria-expanded={more} onClick={() => setMore(!more)}>
            <ChevronRight size={14} className={more ? 'open' : ''} /> {more ? 'Less' : `More it can do (${rest.length})`}
          </button>
          {more && <ul className="guide-cards guide-cards-more">{rest.map(card)}</ul>}
        </>
      )}
      {off.length > 0 && (
        <p className="hint guide-off">
          Turned off: {off.map((f) => FEATURES.find((x) => x.id === f)?.label ?? f).join(', ')}.{' '}
          <button className="text" onClick={() => (onSettings('general'), onClose?.())}>
            <SlidersHorizontal size={13} /> Features
          </button>
        </p>
      )}
    </section>
  )
}

/** The guide as a window (⌘K, the tips, Settings › General › Help). */
export function ServerGuideDialog({ onClose, onSettings }: { onClose: () => void; onSettings: (tab?: SettingsTab) => void }) {
  return (
    <div className="dialog-backdrop" onClick={onClose} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="guide-dialog" role="dialog" aria-label="What your server can do" onClick={(e) => e.stopPropagation()} tabIndex={-1} ref={(el) => el?.focus()}>
        <ServerGuide mode="dialog" onSettings={onSettings} onClose={onClose} />
      </div>
    </div>
  )
}
