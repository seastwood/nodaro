import { useEffect, useRef, useState } from 'react'

/** Sixteen colours that go well together in small pictures. */
export const PIXEL_PALETTE = ['#000000', '#5f574f', '#c2c3c7', '#fff1e8', '#1d2b53', '#29adff', '#83769c', '#7e2553', '#ff004d', '#ff77a8', '#ffccaa', '#ab5236', '#ffa300', '#ffec27', '#00e436', '#008751']

/** Any colour. Passed on when the picker closes, not at every step through it. */
export function AnyColor({ value, label, onPick }: { value: string; label: string; onPick: (color: string) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const pick = useRef(onPick)
  pick.current = onPick
  useEffect(() => {
    const el = ref.current!
    const on = () => pick.current(el.value)
    el.addEventListener('change', on)
    return () => el.removeEventListener('change', on)
  }, [])
  // (it's the browser's own while it's open)
  useEffect(() => {
    ref.current!.value = value
  }, [value])
  return (
    <label className="swatch custom" title="Another colour">
      <input ref={ref} type="color" defaultValue={value} aria-label={label} />
    </label>
  )
}

/** `#abc` or `abcdef`, as people type it, in full; null: it's no colour. */
export function hexColor(text: string): string | null {
  const t = text.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(t)) return `#${[...t].map((c) => c + c).join('')}`
  return /^[0-9a-f]{6}$/.test(t) ? `#${t}` : null
}

/** What's in a colour menu: a palette, the colours already used, a code to type, and any other. */
export function ColorPicker({ value, palette = PIXEL_PALETTE, used, usedLabel, onPick }: { value: string; palette?: string[]; used: string[]; usedLabel: string; onPick: (color: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null)
  const code = typed === null ? null : hexColor(typed)
  const enter = () => {
    if (code && code !== value) onPick(code)
    setTyped(null)
  }
  const row = (colors: string[]) => (
    <div className="color-grid">
      {colors.map((c) => (
        <button key={c} data-keep-open className={`swatch${c === value ? ' on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={c === value} onClick={() => onPick(c)} />
      ))}
    </div>
  )
  return (
    <div className="color-picker">
      <div className="menu-label">Palette</div>
      {row(palette)}
      {used.length > 0 && (
        <>
          <div className="menu-label">{usedLabel}</div>
          {row(used)}
        </>
      )}
      <div className="color-any">
        <AnyColor value={value} label="Any colour" onPick={onPick} />
        <input
          value={typed ?? value}
          aria-label="Colour code"
          aria-invalid={typed !== null && !code}
          maxLength={9}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => setTyped(e.target.value)}
          onBlur={enter}
          onKeyDown={(e) => e.key === 'Enter' && enter()}
        />
      </div>
    </div>
  )
}
