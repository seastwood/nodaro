import { Fragment, Suspense, lazy, useEffect, useRef, useState } from 'react'
import { hideGuide, openGuide, openTips, useGuideHidden } from '../lib/guide'
import { FolderCode, Laptop, Search, X } from 'lucide-react'
import { DARK_THEMES, settings, useSettings, type DarkTheme, type DrawingPaper, type PenPressure, type PencilInTextMode, type Theme, type NoteWidth, type AskSide } from '../lib/settings'

const BACKGROUND_PRESETS = [
  { label: 'Sand', color: '#b08d57' },
  { label: 'Clay', color: '#b5654a' },
  { label: 'Rose', color: '#b0567a' },
  { label: 'Plum', color: '#7a56a8' },
  { label: 'Ocean', color: '#33507a' },
  { label: 'Lagoon', color: '#2c7a78' },
  { label: 'Forest', color: '#3f7a4c' },
  { label: 'Grey', color: '#808080' },
]
const ACCENT_PRESETS = [
  { label: 'Ring gold', color: '#deba70' },
  { label: 'Amber', color: '#e0a100' },
  { label: 'Coral', color: '#f0785a' },
  { label: 'Rose', color: '#e5679b' },
  { label: 'Violet', color: '#9b7bf0' },
  { label: 'Sky', color: '#4ea4f5' },
  { label: 'Teal', color: '#2fb3a3' },
  { label: 'Green', color: '#4caf63' },
]
import { serverInfo } from '../lib/ai'
import { notificationsSupported } from '../lib/notify'
import { deviceOcrAvailable } from '../lib/deviceOcr'
import { deviceSpeechAvailable } from '../lib/speech'

import { SETTINGS_TABS, searchSettings, type SettingsEntry, type SettingsTab } from './settingsTabs'
import { openComputers } from '../lib/terminal'
import { useFeature } from '../lib/features'
import { TEXT_SIZES } from '../lib/textSize'
import { ShadeSetting } from './ShadeSetting'

export { SETTINGS_TABS, type SettingsTab } from './settingsTabs'

// each category's sections load when it's first opened, so Settings opens quickly
const ControllerSection = lazy(() => import('./ControllerSection').then((m) => ({ default: m.ControllerSection })))
const PromptsSection = lazy(() => import('./PromptsSection').then((m) => ({ default: m.PromptsSection })))
const BottomBarSection = lazy(() => import('./BottomBarSection').then((m) => ({ default: m.BottomBarSection })))
const FeaturesSection = lazy(() => import('./FeaturesSection').then((m) => ({ default: m.FeaturesSection })))
const FlashcardsSection = lazy(() => import('./FlashcardsSection').then((m) => ({ default: m.FlashcardsSection })))
const AiAgentsSection = lazy(() => import('./AiAgentsSection').then((m) => ({ default: m.AiAgentsSection })))
const TestBenchSection = lazy(() => import('./AiHealth').then((m) => ({ default: m.TestBenchSection })))
const BackupsSection = lazy(() => import('./BackupsSection').then((m) => ({ default: m.BackupsSection })))
const SharingSection = lazy(() => import('./SharingSection').then((m) => ({ default: m.SharingSection })))
const OffsiteSection = lazy(() => import('./OffsiteSection').then((m) => ({ default: m.OffsiteSection })))
const NewspaperSection = lazy(() => import('./NewspaperSection').then((m) => ({ default: m.NewspaperSection })))
const DictionarySection = lazy(() => import('./DictionarySection'))
const KoreaderSection = lazy(() => import('./KoreaderSection').then((m) => ({ default: m.KoreaderSection })))
const LibrarySection = lazy(() => import('./LibrarySection').then((m) => ({ default: m.LibrarySection })))
const CalibreSection = lazy(() => import('./CalibreSection').then((m) => ({ default: m.CalibreSection })))
const ExportImportSection = lazy(() => import('./ExportImportSection').then((m) => ({ default: m.ExportImportSection })))
const ClipperSection = lazy(() => import('./ClipperSection').then((m) => ({ default: m.ClipperSection })))
const DevicesSection = lazy(() => import('./DevicesSection').then((m) => ({ default: m.DevicesSection })))
const AiAppsSection = lazy(() => import('./AiAppsSection').then((m) => ({ default: m.AiAppsSection })))
const SkillsSection = lazy(() => import('./SkillsSection').then((m) => ({ default: m.SkillsSection })))
const ServerVersionSection = lazy(() => import('./ServerVersionSection').then((m) => ({ default: m.ServerVersionSection })))
const AddonsSection = lazy(() => import('./AddonsSection').then((m) => ({ default: m.AddonsSection })))
const TierSection = lazy(() => import('./TierSection').then((m) => ({ default: m.TierSection })))
const TerminalSection = lazy(() => import('./TerminalSection').then((m) => ({ default: m.TerminalSection })))
const NotificationsSection = lazy(() => import('./NotificationsSection').then((m) => ({ default: m.NotificationsSection })))
const LinkAddressSection = lazy(() => import('./LinkAddressSection').then((m) => ({ default: m.LinkAddressSection })))
const CalendarDigestSection = lazy(() => import('./CalendarDigestSection').then((m) => ({ default: m.CalendarDigestSection })))

const LAST_TAB = 'nodaro.settingsTab'

function lastTab(): SettingsTab {
  try {
    const t = localStorage.getItem(LAST_TAB)
    if (SETTINGS_TABS.some((x) => x.id === t)) return t as SettingsTab
  } catch {
    /* no storage */
  }
  return 'general'
}

/**
 * Settings: a page of its own, in categories – a list down the side on a wide screen, tabs along
 * the top on a phone. The category you were last in opens next time.
 */
export function SettingsDialog({ onClose, tab: initial, section }: { onClose: () => void; tab?: SettingsTab; /** the heading to open at */ section?: string }) {
  const s = useSettings((x) => x)
  const chatOn = useFeature('chat')
  const cardsOn = useFeature('flashcards')
  const connected = Boolean(s.serverUrl && s.token)
  const guideHidden = useGuideHidden()
  // nothing set up yet: start where you connect your server
  const [tab, setTab] = useState<SettingsTab>(() => initial ?? (connected ? lastTab() : 'sync'))
  const pane = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const found = searchSettings(query)
  // a search result: its section, to scroll to once its page is showing
  const [target, setTarget] = useState<string | null>(section ?? null)
  const go = (e: SettingsEntry) => {
    setQuery('')
    setTab(e.tab)
    setTarget(e.title ?? null)
  }
  useEffect(() => {
    try {
      localStorage.setItem(LAST_TAB, tab)
    } catch {
      /* no storage */
    }
    pane.current?.scrollTo({ top: 0 })
    // the chosen tab in view in the strip along the top (phones)
    document.querySelector('.settings-nav .on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tab])
  useEffect(() => {
    if (!target) return
    // sections that load from the server show their heading a moment later: look a few times
    let tries = 0
    const find = () => {
      const want = target.toLowerCase()
      const h = [...(pane.current?.querySelectorAll('h3, h4') ?? [])].find((x) => x.textContent?.trim().toLowerCase() === want)
      if (h) {
        const box = h.closest('section') ?? h
        box.scrollIntoView({ block: 'start', behavior: 'smooth' })
        box.classList.remove('settings-found')
        void (box as HTMLElement).offsetWidth // restart the highlight
        box.classList.add('settings-found')
        setTarget(null)
      } else if (++tries < 20) timer = window.setTimeout(find, 150)
      else setTarget(null)
    }
    let timer = window.setTimeout(find, 0)
    return () => window.clearTimeout(timer)
  }, [target, tab])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const key = s.serverUrl + s.token
  const current = SETTINGS_TABS.find((t) => t.id === tab) ?? SETTINGS_TABS[0]
  const needsServer = (what: string) => <ConnectFirst what={what} onGo={() => setTab('sync')} />

  return (
    <div className="settings-page dialog" role="dialog" aria-label="Settings">
      <header className="settings-head">
        <h2>Settings</h2>
        <button className="icon" onClick={onClose} aria-label="Close settings">
          <X size={20} />
        </button>
      </header>
      <nav className="settings-nav" aria-label="Settings categories">
        <label className="settings-search">
          <Search size={15} />
          <input
            type="search"
            value={query}
            placeholder="Search settings"
            aria-label="Search settings"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && found[0]) go(found[0])
              if (e.key === 'Escape' && query) (e.preventDefault(), e.stopPropagation(), setQuery(''))
            }}
          />
        </label>
        {query.trim() ? (
          <div className="settings-results" role="listbox" aria-label="Matching settings">
            {found.length ? (
              found.map((e, i) => {
                const t = SETTINGS_TABS.find((x) => x.id === e.tab)!
                return (
                  <button key={i} role="option" aria-selected={false} onClick={() => go(e)}>
                    <t.icon size={17} />
                    <span>
                      {e.title ?? t.label}
                      {e.title && e.title !== t.label && <small>{t.advanced ? `Advanced › ${t.label}` : t.label}</small>}
                    </span>
                  </button>
                )
              })
            ) : (
              <p className="hint">Nothing matches “{query.trim()}”.</p>
            )}
          </div>
        ) : (
          <div role="tablist" aria-label="Settings categories" className="settings-tabs" data-scroll-x>
            {SETTINGS_TABS.map((t, i) => (
              <Fragment key={t.id}>
                {t.advanced && !SETTINGS_TABS[i - 1]?.advanced && (
                  <div className="settings-group" role="presentation">
                    Advanced
                  </div>
                )}
                <button role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'on' : ''} onClick={() => setTab(t.id)}>
                  <t.icon size={17} />
                  <span>{t.label}</span>
                </button>
              </Fragment>
            ))}
          </div>
        )}
      </nav>
      <div className="settings-pane" ref={pane} role="tabpanel" aria-label={current.label}>
        <h2 className="settings-title">{current.label}</h2>
        <p className="hint">{current.blurb}</p>

        <Suspense fallback={<p className="hint settings-loading">Loading…</p>}>
        {tab === 'general' && (
          <>
            <section>
              <h3>Appearance</h3>
              <label>Show a menu when I type / in a note<input type="checkbox" checked={s.slashMenu !== false} onChange={(e) => settings.set({ slashMenu: e.target.checked })} /></label>
              <label>
                Theme
                <select value={s.theme} onChange={(e) => settings.set({ theme: e.target.value as Theme })}>
                  <option value="system">Match system</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </label>
              <label>
                Dark theme
                <select value={s.darkTheme ?? 'recon'} onChange={(e) => settings.set({ darkTheme: e.target.value as DarkTheme })}>
                  {DARK_THEMES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              {s.theme === 'light' && <p className="hint">Used when the app is dark: choose Dark or Match system above.</p>}
              <div className="accent-pick">
                <span>Accent colour</span>
                <div className="accent-swatches" role="radiogroup" aria-label="Accent colour">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!s.accentColor}
                    className={'accent-own' + (!s.accentColor ? ' on' : '')}
                    onClick={() => settings.set({ accentColor: undefined })}
                  >
                    Theme's
                  </button>
                  {ACCENT_PRESETS.map((p) => (
                    <button
                      key={p.color}
                      type="button"
                      role="radio"
                      aria-checked={s.accentColor === p.color}
                      aria-label={p.label}
                      title={p.label}
                      className={'accent-swatch' + (s.accentColor === p.color ? ' on' : '')}
                      style={{ background: p.color }}
                      onClick={() => settings.set({ accentColor: p.color })}
                    />
                  ))}
                  <label className={'accent-swatch accent-custom' + (s.accentColor && !ACCENT_PRESETS.some((p) => p.color === s.accentColor) ? ' on' : '')} title="Pick any colour">
                    <input type="color" aria-label="Pick any colour" value={s.accentColor ?? '#deba70'} onChange={(e) => settings.set({ accentColor: e.target.value })} />
                  </label>
                </div>
              </div>
              <p className="hint">Icons, links, buttons and highlights. "Theme's" follows the theme: gold, and in Nodaro Dark the icon's gold ring.</p>
              <div className="accent-pick">
                <span>Background colour</span>
                <div className="accent-swatches" role="radiogroup" aria-label="Background colour">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!s.backgroundColor}
                    className={'accent-own' + (!s.backgroundColor ? ' on' : '')}
                    onClick={() => settings.set({ backgroundColor: undefined })}
                  >
                    Theme's
                  </button>
                  {BACKGROUND_PRESETS.map((p) => (
                    <button
                      key={p.color}
                      type="button"
                      role="radio"
                      aria-checked={s.backgroundColor === p.color}
                      aria-label={p.label}
                      title={p.label}
                      className={'accent-swatch' + (s.backgroundColor === p.color ? ' on' : '')}
                      style={{ background: p.color }}
                      onClick={() => settings.set({ backgroundColor: p.color })}
                    />
                  ))}
                  <label className={'accent-swatch accent-custom' + (s.backgroundColor && !BACKGROUND_PRESETS.some((p) => p.color === s.backgroundColor) ? ' on' : '')} title="Pick any colour">
                    <input type="color" aria-label="Pick any colour" value={s.backgroundColor ?? '#33507a'} onChange={(e) => settings.set({ backgroundColor: e.target.value })} />
                  </label>
                </div>
              </div>
              <p className="hint">Tints the whole app. Your colour is kept pale in light mode and deep in dark mode, so text stays easy to read.</p>
              <label>
                Text size in notes
                <select value={s.textSize ?? 100} onChange={(e) => settings.set({ textSize: Number(e.target.value) === 100 ? undefined : Number(e.target.value) })}>
                  {TEXT_SIZES.map((n) => (
                    <option key={n} value={n}>
                      {n}%{n === 100 ? ' (normal)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Note width
                <select value={s.noteWidth ?? 'readable'} onChange={(e) => settings.set({ noteWidth: e.target.value as NoteWidth })}>
                  <option value="readable">Readable (recommended)</option>
                  <option value="wide">Wide</option>
                  <option value="full">Full width</option>
                </select>
              </label>
              <p className="hint">How far a note's text runs across the screen. Readable keeps lines short enough to read easily; Wide and Full width use more of a big screen, handy for tables and long checklists.</p>
              {chatOn && (
                <>
                  <label>
                    Ask chat side
                    <select value={s.askSide ?? 'right'} onChange={(e) => settings.set({ askSide: e.target.value as AskSide })}>
                      <option value="right">Right of the note</option>
                      <option value="left">Left of the note</option>
                    </select>
                  </label>
                  <p className="hint">Where "Ask your notes" sits beside a note on an iPad or computer. On the left, your writing hand doesn't cover it while you write (handy if you're right-handed). On a phone it always slides in from the right.</p>
                </>
              )}
            </section>

            <section>
              <h3>Checklists</h3>
              <label className="check">
                <input type="checkbox" checked={s.sortChecked !== false} onChange={(e) => settings.set({ sortChecked: e.target.checked })} />
                Move ticked items below the unticked ones (unticking moves an item back up)
              </label>
              <label className="check">
                <input type="checkbox" checked={s.checklistStyle !== 'plain'} onChange={(e) => settings.set({ checklistStyle: e.target.checked ? 'bubbles' : 'plain' })} />
                Show to-do items as boxes to write in (off: plain lines)
              </label>
            </section>

            <ControllerSection />

            <BottomBarSection />

            <FeaturesSection />
            {cardsOn && <FlashcardsSection />}

            <section>
              <h3>Help</h3>
              <div className="help-buttons">
                <button onClick={openGuide}>What your server can do</button>
                <button onClick={openTips}>Show the tips again</button>
              </div>
              <label className="check">
                <input type="checkbox" checked={!guideHidden} onChange={(e) => hideGuide(!e.target.checked)} />
                Show “What your server can do” while All Notes is empty
              </label>
            </section>
          </>
        )}

        {tab === 'sync' && (
          <>
            <TierSection />
            <SyncServerSection />
            {connected && (
              <section>
                <h3>Address for links</h3>
                <LinkAddressSection />
              </section>
            )}
            {connected && <ServerVersionSection />}
            {connected && (
              <section>
                <h3>Devices</h3>
                <DevicesSection key={key} />
              </section>
            )}
            {connected && (
              <section>
                <h3>Browser clipper</h3>
                <ClipperSection key={key} />
              </section>
            )}
          </>
        )}

        {tab === 'ai' &&
          (connected ? (
            <>
              <AiAgentsSection key={key} />
              <section>
                <h3>AI apps that read your notes</h3>
                <AiAppsSection key={key} />
              </section>
              <section>
                <h3>Skills</h3>
                <SkillsSection key={`skills${key}`} onLeave={onClose} />
              </section>
              <TestBenchSection />
            </>
          ) : (
            needsServer('AI agents are set up on your server')
          ))}

        {tab === 'prompts' && (connected ? <PromptsSection key={key} /> : needsServer('The prompts are kept on your server'))}

        {tab === 'recognition' && (
          <>
            {connected ? (
              <section>
                <AiAgentsSection key={key} part="recognition" />
              </section>
            ) : (
              needsServer('Reading handwriting, pictures and recordings for search happens on your server')
            )}

            {deviceOcrAvailable() && (
              <section>
                <h3>Handwriting recognition on this device</h3>
                <label className="check">
                  <input type="checkbox" checked={s.deviceOcr} onChange={(e) => settings.set({ deviceOcr: e.target.checked })} />
                  Use Apple’s on-device recognition (fast, private, works offline)
                </label>
                {s.deviceOcr && (
                  <label>
                    “Convert to text” uses
                    <select
                      value={s.ocrFirst ?? 'device'}
                      onChange={(e) =>
                        settings.set({
                          ocrFirst: e.target.value as 'device' | 'server',
                        })
                      }
                    >
                      <option value="device">Apple first – your server’s models if it finds nothing</option>
                      <option value="server">Your server’s models first – Apple when offline or they fail</option>
                    </select>
                  </label>
                )}
                <p className="hint">
                  Your handwriting stays ink until you press “Convert to text” (on a drawing, a picture, or “Convert all handwriting” in the note’s ⋯ menu).{' '}
                  {s.ocrFirst === 'server'
                    ? 'Your server’s handwriting agents read it (Settings › AI agents); Apple’s recognizer on this device steps in when the server can’t be reached or finds nothing. The Jobs list shows which one did each conversion.'
                    : 'Apple’s recognizer runs on this device; your server’s AI agents are used only if it finds nothing. The Jobs list shows which one did each conversion.'}
                </p>
                <label className="check">
                  <input type="checkbox" checked={s.backgroundOcr} onChange={(e) => settings.set({ backgroundOcr: e.target.checked })} />
                  Make handwriting searchable in the background (only stores hidden search text – never changes your note)
                  {s.ocrFirst === 'server' ? ' – with your server’s models first, the server does this' : ''}
                </label>
                {s.deviceOcr && (
                  <label className="check">
                    <input type="checkbox" checked={s.deviceOcrCleanup} onChange={(e) => settings.set({ deviceOcrCleanup: e.target.checked })} />
                    Then polish the result with my “Clean up converted text” agent when online
                  </label>
                )}
              </section>
            )}

            {deviceSpeechAvailable() && (
              <section>
                <h3>Audio transcription on this device</h3>
                <label className="check">
                  <input type="checkbox" checked={s.deviceSpeech} onChange={(e) => settings.set({ deviceSpeech: e.target.checked })} />
                  Use Apple’s speech recognition for “Transcribe” (private, works offline for most languages)
                </label>
                <p className="hint">
                  Your server’s “Audio to text” agents (e.g. a Whisper server) are used when Apple can’t read the recording or finds no speech.
                </p>
              </section>
            )}
          </>
        )}

        {tab === 'pencil' && (
          <section>
            <h3>Apple Pencil &amp; drawing</h3>
            <label className="check">
              <input type="checkbox" checked={s.fingerDrawing} onChange={(e) => settings.set({ fingerDrawing: e.target.checked })} />
              Draw with finger in an open drawing (tap a drawing to open it; two fingers scroll). Otherwise only Apple Pencil and mouse draw
            </label>
            <label className="check">
              <input type="checkbox" checked={s.inkToolbar === 'always'} onChange={(e) => settings.set({ inkToolbar: e.target.checked ? 'always' : 'pencil-hidden' })} />
              Always show the drawing toolbar at the bottom. Otherwise it hides once you use Apple Pencil: tap Tools by the drawing for pens, colours and sizes, or in the iPad app squeeze or double-tap the Pencil
            </label>
            <label>
              Drawing background
              <select value={s.drawingPaper ?? 'dots'} onChange={(e) => settings.set({ drawingPaper: e.target.value as DrawingPaper })}>
                <option value="dots">Dots (while drawing)</option>
                <option value="lines">Lines – for writing and journaling</option>
                <option value="grid">Squares – for maths and sketches</option>
                <option value="none">Plain</option>
              </select>
            </label>
            <label>
              Pen pressure (how much pressing harder thickens the line)
              <select value={s.penPressure ?? 'normal'} onChange={(e) => settings.set({ penPressure: e.target.value as PenPressure })}>
                <option value="off">Off – even lines</option>
                <option value="light">Light</option>
                <option value="normal">Normal</option>
                <option value="strong">Strong – like a brush pen</option>
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={s.tiltShading !== false} onChange={(e) => settings.set({ tiltShading: e.target.checked })} />
              Shade with the side of the pencil: the Pencil tool draws wider, lighter and grainier the more you lean it
            </label>
            {s.tiltShading !== false && <ShadeSetting />}
            <label className="check">
              <input type="checkbox" checked={s.rollTip !== false} onChange={(e) => settings.set({ rollTip: e.target.checked })} />
              Flat tip that turns: roll an Apple Pencil Pro for thick or thin lines with the marker and highlighter
            </label>
            <p className="hint">Applies to what you write from now on, and looks the same on every device.</p>
            <p className="hint">Your lines are drawn exactly as you write them. These change them, if you like that better:</p>
            <label className="check">
              <input type="checkbox" checked={Boolean(s.smoothInk)} onChange={(e) => settings.set({ smoothInk: e.target.checked })} />
              Smooth my lines: evens out small shakes, uneven pressure and hooks at the ends (new lines only)
            </label>
            <label className="check">
              <input type="checkbox" checked={Boolean(s.inkAhead)} onChange={(e) => settings.set({ inkAhead: e.target.checked })} />
              Draw a little ahead of the Pencil on a canvas: feels quicker, but the tip of the line may move as you turn
            </label>
            <label className="check">
              <input type="checkbox" checked={Boolean(s.shapeSnap)} onChange={(e) => settings.set({ shapeSnap: e.target.checked })} />
              Hold the pen still at the end of a line, box, circle or arrow to make it a clean shape
            </label>
            <label>
              When the Pencil touches typed text
              <select
                value={s.pencilInText}
                onChange={(e) =>
                  settings.set({
                    pencilInText: e.target.value as PencilInTextMode,
                  })
                }
              >
                <option value="scribble">Use iPadOS Scribble (writing on text becomes typed text; off while editing a drawing)</option>
                <option value="draw">Start a drawing there</option>
              </select>
            </label>
            {s.pencilInText === 'scribble' && (
              <p className="hint">
                Scribble must also be on in the iPad's Settings › Apple Pencil › Scribble. To start a drawing, use the pen button in the toolbar.
              </p>
            )}
            <label className="check">
              <input type="checkbox" checked={Boolean(s.debugInput)} onChange={(e) => settings.set({ debugInput: e.target.checked })} />
              Log typing and Scribble events (troubleshooting – shown in Xcode’s console as “[input]”)
            </label>
            <p className="hint">
              Pencil double-tap follows your iPad setting (Settings › Apple Pencil). Squeezing an Apple Pencil Pro opens the tool palette with undo, tools and
              colours.
            </p>
          </section>
        )}

        {tab === 'notifications' && (
          <>
            {deviceSpeechAvailable() && (
              <section>
                <h3>Reminders</h3>
                <label className="check">
                  <input type="checkbox" checked={s.dueReminders !== false} onChange={(e) => settings.set({ dueReminders: e.target.checked })} />
                  Remind me at 9:00 on the day a checklist item is due (type “!friday”, “!tomorrow”, “!oct 12” in an item)
                </label>
              </section>
            )}

            {(connected || notificationsSupported()) && (
              <section>
                <h3>Notifications</h3>
                <NotificationsSection key={key} />
              </section>
            )}

            {connected ? (
              <section>
                <h3>Calendar &amp; weekly digest</h3>
                <CalendarDigestSection key={key} />
              </section>
            ) : (
              needsServer('Notifications, the calendar feed and the weekly digest come from your server')
            )}
          </>
        )}

        {tab === 'data' &&
          (connected ? (
            <>
              <section>
                <h3>Shared with others</h3>
                <SharingSection />
              </section>
              <section>
                <h3>Backups</h3>
                <BackupsSection key={key} />
                <OffsiteSection key={`offsite${key}`} />
              </section>
              <section>
                <h3>Export &amp; import</h3>
                <ExportImportSection />
              </section>
              <section>
                <h3>File library</h3>
                <LibrarySection key={`library${key}`} onClose={onClose} />
              </section>
              <section>
                <h3>Calibre library</h3>
                <CalibreSection key={`calibre${key}`} />
              </section>
              <section>
                <h3>Newspaper</h3>
                <NewspaperSection key={`newspaper${key}`} />
              </section>
              <section>
                <h3>Dictionaries</h3>
                <DictionarySection key={`dictionary${key}`} />
              </section>
              <section>
                <h3>KOReader</h3>
                <KoreaderSection key={`koreader${key}`} />
              </section>
            </>
          ) : (
            // on its own, export and import still work (from this device): the backup is a zip in iCloud Drive
            <section>
              <h3>Export &amp; import</h3>
              <ExportImportSection />
              <p className="hint">Automatic nightly backups, offsite copies and sharing folders with others need a server.</p>
            </section>
          ))}

        {tab === 'workspace' && (connected ? <TerminalSection /> : needsServer('The terminal and the workspace run on your server'))}

        {tab === 'addons' && (connected ? <AddonsSection /> : needsServer('Add-ons are programs on your server'))}

        {tab === 'machines' && (connected ? <ComputersSection /> : needsServer('Projects on other computers are reached from your server'))}
        </Suspense>
      </div>
    </div>
  )
}

/** Settings › Advanced › Computers: they're added and checked in the workspace (it holds the unlock their SSH keys need). */
function ComputersSection() {
  const on = useFeature('workspace')
  return (
    <section>
      <h3>Computers</h3>
      <p className="hint">
        A workspace project can be on another computer, like your MacBook. Its files, git, terminal tabs and Automations then run there over SSH, while it’s awake and on your
        network (or WireGuard/Tailscale). You add one in three steps: its address, one line for its <code>~/.ssh/authorized_keys</code>, and its fingerprint.
      </p>
      {on ? (
        <div className="row">
          <button className="primary" onClick={openComputers}>
            <Laptop size={15} /> Open Computers in the workspace
          </button>
        </div>
      ) : (
        <p className="hint">
          <FolderCode size={14} /> The workspace is turned off (General › Features), and computers belong to its projects.
        </p>
      )}
    </section>
  )
}

/** Where to find what a tab needs, before a server is connected. */
function ConnectFirst({ what, onGo }: { what: string; onGo: () => void }) {
  return (
    <div className="setup-problem">
      <strong>Connect your server first</strong>
      <div>{what}. Enter its address and access token (NODARO_TOKEN in /etc/nodaro.env) under Sync &amp; devices.</div>
      <button onClick={onGo}>Go to Sync &amp; devices</button>
    </div>
  )
}

/** The server this device syncs with: test it, connect, disconnect. */
function SyncServerSection() {
  const s = useSettings((x) => x)
  const [url, setUrl] = useState(s.serverUrl)
  const [token, setToken] = useState(s.token)
  const [status, setStatus] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)

  const unsaved = url !== s.serverUrl || token !== s.token

  const test = async () => {
    setTesting(true)
    setStatus(null)
    try {
      const info = await serverInfo(url, token)
      if (!info.authorized) setStatus('❌ Server reachable, but the token is wrong.')
      else {
        const ai = Object.entries(info.ai)
          .filter(([, v]) => v)
          .map(([k]) => k)
        setStatus(
          `✅ Connected to Nodaro ${info.version}. AI: ${ai.length ? ai.join(', ') : 'off'}. Audio transcription: ${info.transcription ? 'on' : 'off'}.` +
            (unsaved ? ' Press “Save & connect” to start using it.' : ''),
        )
      }
    } catch (e) {
      setStatus(`❌ Could not reach the server: ${(e as Error).message}`)
    } finally {
      setTesting(false)
    }
  }

  return (
    <section>
      <h3>Sync server</h3>
      <p className="hint">
        Notes always work offline. Connect your self-hosted Nodaro server to sync between devices, back up, search attachments and use AI. Leave empty to
        keep everything on this device.
      </p>
      <label>
        Server address
        <input value={url} placeholder="https://notes.example.com" onChange={(e) => setUrl(e.target.value.trim())} autoCapitalize="off" autoCorrect="off" />
      </label>
      <label>
        Access token
        <input value={token} type="password" placeholder="NODARO_TOKEN from the server" onChange={(e) => setToken(e.target.value.trim())} />
      </label>
      <div className="row">
        <button onClick={test} disabled={!url || testing}>
          {testing ? 'Testing…' : 'Test connection'}
        </button>
        <button className="primary" onClick={() => settings.set({ serverUrl: url, token })}>
          Save &amp; connect
        </button>
        {s.serverUrl && (
          <button
            onClick={() => {
              settings.set({ serverUrl: '', token: '' })
              setUrl('')
              setToken('')
            }}
          >
            Disconnect
          </button>
        )}
      </div>
      {status && <p className="status">{status}</p>}
      {unsaved && url && token && <p className="status warn-text">You have unsaved changes – press “Save &amp; connect”.</p>}
    </section>
  )
}
