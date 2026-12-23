import { useState } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { startOver, useDemo } from '../lib/demo'

/** The public demo's banner (lib/demo.ts): what this is, the tour, and Start over. */
export function DemoBanner({ onTour }: { onTour: () => void }) {
  const on = useDemo()
  const [hidden, setHidden] = useState(false)
  if (!on || hidden) return null
  return (
    <div className="update-banner demo-banner" role="status">
      <span className="update-banner-text">Nodaro demo: what you write stays in this browser.</span>
      <button onClick={onTour}>Tour</button>
      <button
        onClick={() => {
          if (confirm('Start over? Your changes in this demo are wiped and the sample notes come back.')) void startOver()
        }}
      >
        <RotateCcw size={14} /> Start over
      </button>
      <button onClick={() => setHidden(true)} aria-label="Hide" title="Hide">
        <X size={14} />
      </button>
    </div>
  )
}
