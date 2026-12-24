// App (App.tsx): the theme, dark palette, accent and background colours and checklist look, applied to the page.
import { useEffect } from 'react'
import { accentVars, useSettings } from './lib/settings'
import { BACKGROUND_VARS, backgroundVars } from './lib/background'
import { useMedia } from './lib/media'

export function useTheme() {
  const theme = useSettings((s) => s.theme)
  const darkTheme = useSettings((s) => s.darkTheme)
  const accentColor = useSettings((s) => s.accentColor)
  const backgroundColor = useSettings((s) => s.backgroundColor)
  const checklistStyle = useSettings((s) => s.checklistStyle)
  const noteWidth = useSettings((s) => s.noteWidth)
  useEffect(() => {
    // read by .note-content and .note-footer (editor.css, note-links.css)
    const w = noteWidth === 'wide' ? '1200px' : noteWidth === 'full' ? 'none' : ''
    if (w) document.documentElement.style.setProperty('--note-max-w', w)
    else document.documentElement.style.removeProperty('--note-max-w')
  }, [noteWidth])
  const textSize = useSettings((s) => s.textSize)
  useEffect(() => {
    // read by .note-content (editor.css) and .rt-page (read-order.css)
    if (textSize && textSize !== 100) document.documentElement.style.setProperty('--note-text-scale', String(textSize / 100))
    else document.documentElement.style.removeProperty('--note-text-scale')
  }, [textSize])
  useEffect(() => {
    document.documentElement.classList.toggle('checklist-bubbles', checklistStyle !== 'plain')
  }, [checklistStyle])
  const systemDark = useMedia('(prefers-color-scheme: dark)')
  useEffect(() => {
    const mode = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme
    document.documentElement.dataset.theme = mode
    // which dark theme (data-theme stays "dark" for both, so everything dark-aware keeps working)
    if (mode === 'dark' && darkTheme === 'nodaro') document.documentElement.dataset.palette = 'nodaro'
    else delete document.documentElement.dataset.palette
    // a colour of your own: inline, so it wins over every theme
    const root = document.documentElement
    for (const k of Object.keys(accentVars('#000', false))) root.style.removeProperty(k)
    if (accentColor && /^#[0-9a-f]{6}$/i.test(accentColor)) {
      for (const [k, v] of Object.entries(accentVars(accentColor, mode === 'dark'))) root.style.setProperty(k, v)
      root.dataset.accent = 'custom'
    } else delete root.dataset.accent
    for (const k of BACKGROUND_VARS) root.style.removeProperty(k)
    if (backgroundColor) {
      const muted = getComputedStyle(root).getPropertyValue('--muted').trim()
      for (const [k, v] of Object.entries(backgroundVars(backgroundColor, mode === 'dark', muted))) root.style.setProperty(k, v)
    }
    // Safari (and the home-screen app) colour the status bar and toolbar areas with
    // the theme colour: follow the app's appearance, not just the phone's
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    if (!bg) return
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
    metas.slice(1).forEach((m) => m.remove())
    const meta = metas[0] ?? document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'theme-color' }))
    meta.removeAttribute('media')
    meta.content = bg
  }, [theme, systemDark, darkTheme, accentColor, backgroundColor])
}
