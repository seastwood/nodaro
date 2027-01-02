import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { topLayer } from '../../lib/layers'
import { Gauge, GitBranch, Users, X, Zap } from 'lucide-react'

/**
 * Everything that is set up about a project's automations, on a page of its own (laid out like Settings). The side
 * panel (AutomationsPanel.tsx, which fills this page) only shows what's going on.
 */
export type AutomationsTab = 'who' | 'autos' | 'limits' | 'github'

const TABS: { id: AutomationsTab; label: string; icon: typeof Users; blurb: string }[] = [
  { id: 'who', label: 'Who does what', icon: Users, blurb: 'Which AI does your to-dos, and who steps in.' },
  { id: 'autos', label: 'Automations', icon: Zap, blurb: 'When AI starts by itself, and what it may do.' },
  { id: 'limits', label: 'Usage limits', icon: Gauge, blurb: 'How much of each plan automations may use. Applies to every project.' },
  { id: 'github', label: 'GitHub', icon: GitBranch, blurb: 'Watch this project’s GitHub for new issues and failed runs.' },
]

export function AutomationsPage({ name, tab, github, editing, onTab, onClose, children }: {
  /** the project's name */
  name: string
  tab: AutomationsTab
  /** the server can watch GitHub (older ones can't) */
  github: boolean
  /** a form is open: Escape leaves it (Cancel or the ✕ closes it), so what was typed isn't lost to a stray key */
  editing: boolean
  onTab: (t: AutomationsTab) => void
  onClose: () => void
  children: ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // (not when something is over the page: the Escape is for that)
      if (e.key !== 'Escape' || e.defaultPrevented || editing || !topLayer()?.matches('.auto-page')) return
      e.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, editing])
  const current = TABS.find((t) => t.id === tab)!
  return createPortal(
    <div className="settings-page dialog auto-page" role="dialog" aria-modal="true" aria-label="Automation settings">
      <header className="settings-head">
        <h2>Automations{name && ` · ${name}`}</h2>
        <button className="icon" onClick={onClose} aria-label="Close automation settings">
          <X size={18} />
        </button>
      </header>
      <nav className="settings-nav" aria-label="Automation settings">
        <div role="tablist" aria-label="Automation settings" className="settings-tabs" data-scroll-x>
          {TABS.filter((t) => t.id !== 'github' || github).map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => onTab(t.id)}>
              <t.icon size={16} /> {t.label}
            </button>
          ))}
        </div>
      </nav>
      <div className="settings-pane" role="tabpanel" aria-label={current.label} key={tab}>
        <h2 className="settings-title">{current.label}</h2>
        <p className="hint">{current.blurb}</p>
        {children}
      </div>
    </div>,
    document.body,
  )
}
