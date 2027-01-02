import { useEffect, useRef } from 'react'
import { Gamepad2, Keyboard, X } from 'lucide-react'
import { PAD_ACTIONS, buttonName, controller, padButtons, type PadAction } from '../lib/controller'
import { useSettings } from '../lib/settings'
import { useStore } from '../lib/store'

const apple = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
const MOD = apple ? '⌘' : 'Ctrl+'
const ALT = apple ? '⌥' : 'Alt+'

const KEYS: [string, [string, string][]][] = [
  [
    'Everywhere',
    [
      [`${MOD}K`, 'Any command, or any note'],
      ['F6', 'Next part of the screen (folders, notes, note, chat)'],
      ['Tab', 'Next button or row; Shift goes back'],
      ['↑ ↓', 'Move in a list or a menu'],
      ['Enter', 'Open or press'],
      ['Esc', 'Close'],
      [`${ALT}Page Up / Down`, 'Previous or next note in the list'],
      ['?', 'This window'],
    ],
  ],
  [
    'In a note',
    [
      ['Page Up / Down', 'A screen up or down'],
      [`${MOD}↑ ↓`, 'Top or bottom'],
      [`${MOD}F`, 'Find'],
      [`${MOD}[ ]`, 'Back and forward through links'],
    ],
  ],
  [
    'Reading a book',
    [
      ['← →', 'Turn the page (space and Page Up / Down too)'],
      ['+ −', 'Larger or smaller text'],
      ['Esc', 'Show or hide the bars'],
      [`${MOD}F`, 'Search in the book'],
      ['S', 'Select text: arrows go to a word, Shift with them selects, Enter is done'],
    ],
  ],
  [
    'Flash cards',
    [
      ['Space', 'Turn the card over'],
      ['1 2 3 4', 'Again, Hard, Good, Easy (← Again, → Good)'],
      ['S', 'Shuffle'],
      ['Esc', 'Stop studying'],
    ],
  ],
  [
    'Presenting',
    [
      ['← →', 'Previous and next slide (so do space, Page Up / Down and a clicker)'],
      ['L D E', 'Red dot to point with, draw, wipe the drawing'],
      ['B', 'Dark screen'],
      ['S F', 'Your speaker notes in a second window, full screen'],
      ['Esc', 'Stop'],
    ],
  ],
]

/** What the keys and a controller's buttons do: the ? key, ⌘K, or the controller's own help button. */
export function ControlsHelp({ onClose }: { onClose: () => void }) {
  const pad = useStore(controller, (s) => s.pad)
  const own = useSettings((s) => s.controller)
  const buttons = padButtons(own?.buttons)
  const b = (a: PadAction) => <kbd>{buttonName(pad?.kind ?? 'xbox', buttons[a])}</kbd>
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const padPart = (
    <section>
      <h3>
        <Gamepad2 size={17} aria-hidden /> Controller
      </h3>
      <p className="hint">{pad ? `${pad.name} is connected${own?.off ? ', but turned off in Settings' : ''}.` : 'Connect one over Bluetooth or USB, then press any button. Shown here with an Xbox controller’s names.'}</p>
      <dl>
        <dt>D-pad or left stick</dt>
        <dd>Move from button to button (up and down stay in the column you’re in); in a note, scroll</dd>
        <dt>Right stick</dt>
        <dd>Scroll</dd>
        {PAD_ACTIONS.map((a) => (
          <div key={a.id}>
            <dt>{b(a.id)}</dt>
            <dd>{a.label}</dd>
          </div>
        ))}
      </dl>
      <h4>Reading a book</h4>
      <dl>
        <dt>D-pad</dt>
        <dd>Turn the page (so do {b('previous')} {b('next')} and the right stick)</dd>
        <dt>{b('press')}</dt>
        <dd>
          To the buttons at the top; {b('back')} goes back to the page, and again closes the book
        </dd>
        <dt>Select text</dt>
        <dd>
          In the menu with the sparkles: the D-pad goes to a word, {b('press')} starts selecting there, and {b('press')} again is done
        </dd>
      </dl>
      <h4>Flash cards</h4>
      <dl>
        <dt>{b('press')}</dt>
        <dd>Turn the card over</dd>
        <dt>← ↓ → ↑</dt>
        <dd>Then: Again, Hard, Good, Easy</dd>
      </dl>
      <h4>Presenting</h4>
      <dl>
        <dt>← →</dt>
        <dd>Previous and next slide (so do {b('previous')} {b('next')})</dd>
        <dt>Right stick</dt>
        <dd>Moves a red dot to point with; {b('more')} puts it away</dd>
      </dl>
    </section>
  )
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog controls-help" role="dialog" aria-modal="true" aria-label="Keyboard and controller" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>Keyboard and controller</h2>
          <button ref={close} className="icon" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        <div className="controls-cols">
          {pad && padPart}
          <section>
            <h3>
              <Keyboard size={17} aria-hidden /> Keyboard
            </h3>
            <p className="hint">Page-turner remotes work too: most act as a keyboard’s arrow or Page Up and Page Down keys.</p>
            {KEYS.map(([title, keys]) => (
              <div key={title}>
                <h4>{title}</h4>
                <dl>
                  {keys.map(([k, what]) => (
                    <div key={k}>
                      <dt>
                        <kbd>{k}</kbd>
                      </dt>
                      <dd>{what}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </section>
          {!pad && padPart}
        </div>
      </div>
    </div>
  )
}
