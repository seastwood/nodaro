import { FEATURES, featuresOff, setFeature } from '../lib/features'
import { useStore } from '../lib/store'

/** Settings › General › Features: turn off what you don't use, so it leaves the sidebar, menus and ⌘K (lib/features). */
export function FeaturesSection() {
  const off = useStore(featuresOff, (s) => s.off)
  return (
    <section className="features-section">
      <h3>Features</h3>
      <p className="hint">
        Turn off what you don’t use: it leaves the sidebar, menus, toolbar and ⌘K. Notes that already use it still show it. This follows you to every device that syncs with
        your server.
      </p>
      {FEATURES.map((f) => (
        <label key={f.id} className="check feature-toggle">
          <input type="checkbox" checked={!off.includes(f.id)} onChange={(e) => setFeature(f.id, e.target.checked)} />
          <f.icon size={16} aria-hidden />
          <span>
            <strong>{f.label}</strong> <span className="muted">– {f.blurb}</span>
          </span>
        </label>
      ))}
    </section>
  )
}
