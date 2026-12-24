import { useEffect, useRef, useState } from 'react'
import { PAD_ACTIONS, buttonName, captureButton, controller, padButtons, withButton, type PadAction, type PadSettings } from '../lib/controller'
import { controlsHelp } from '../lib/keyboardNav'
import { settings, useSettings } from '../lib/settings'
import { useStore } from '../lib/store'

/** Settings › General › Controller & keyboard: which button does what, and how fast the stick scrolls. */
export function ControllerSection() {
  const pad = useStore(controller, (s) => s.pad)
  const own = useSettings((s) => s.controller) ?? {}
  const set = (patch: PadSettings) => settings.set({ controller: { ...own, ...patch } })
  const buttons = padButtons(own.buttons)
  const kind = pad?.kind ?? 'xbox'
  /** waiting for a button to be pressed for this action */
  const [waiting, setWaiting] = useState<PadAction | null>(null)
  const stop = useRef<(() => void) | null>(null)
  const end = () => {
    stop.current?.()
    stop.current = null
    setWaiting(null)
  }
  useEffect(() => () => stop.current?.(), [])
  // (switched off while it waits)
  useEffect(() => {
    if (!pad) end()
  }, [pad])
  const change = (a: PadAction) => {
    end()
    if (waiting === a) return
    setWaiting(a)
    stop.current = captureButton((button) => {
      const now = settings.get().controller ?? {}
      settings.set({ controller: { ...now, buttons: withButton(now.buttons, a, button) } })
      setWaiting(null)
    })
  }
  return (
    <section className="controller-section">
      <h3>Controller &amp; keyboard</h3>
      <p className="hint">
        Use Nodaro with a game controller (Xbox, PlayStation, Switch, 8BitDo…): turn a book’s pages, study flash cards, scroll, zoom and go from note to note.{' '}
        {pad ? <strong>{pad.name} is connected.</strong> : 'Connect one over Bluetooth or USB, then press any button on it.'}
      </p>
      <div className="help-buttons">
        <button onClick={() => controlsHelp.set({ open: true })}>What the keys and buttons do</button>
      </div>
      <label className="check">
        <input type="checkbox" checked={!own.off} onChange={(e) => set({ off: !e.target.checked })} />
        Use a controller when one is connected
      </label>
      {!own.off && (
        <>
          <label>
            Scrolling speed (right stick)
            <select value={own.speed ?? ''} onChange={(e) => set({ speed: (e.target.value || undefined) as PadSettings['speed'] })}>
              <option value="slow">Slow</option>
              <option value="">Normal</option>
              <option value="fast">Fast</option>
            </select>
          </label>
          <ul className="pad-buttons" aria-label="Buttons">
            {PAD_ACTIONS.map((a) => (
              <li key={a.id}>
                <span>{a.label}</span>
                <button
                  onClick={() => change(a.id)}
                  disabled={!pad}
                  aria-label={waiting === a.id ? `${a.label}: press a button on the controller, or here to cancel` : `${a.label}: ${buttonName(kind, buttons[a.id])}. Change`}
                  className={waiting === a.id ? 'on' : ''}
                >
                  <span role="status">{waiting === a.id ? 'Press a button…' : buttonName(kind, buttons[a.id])}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="hint">{pad ? 'To change one, choose it here, then press the button you want on the controller. The two swap.' : 'With a controller connected, you can change its buttons here.'} The D-pad and the left stick always move.</p>
          {own.buttons && Object.keys(own.buttons).length > 0 && (
            <div className="help-buttons">
              <button onClick={() => (end(), set({ buttons: undefined }))}>Put the buttons back as they were</button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
