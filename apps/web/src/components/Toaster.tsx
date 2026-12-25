import { useEffect } from 'react'
import { X } from 'lucide-react'
import { announce } from '../lib/announce'
import { dismissToast, useToast } from '../lib/toast'

export function Toaster() {
  const t = useToast()
  // (what appears along with its words isn't reliably said: lib/announce)
  useEffect(() => {
    if (t) announce([t.text, t.undo ? 'Undo is available' : t.action?.label].filter(Boolean).join('. '))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t?.id])
  if (!t) return null
  return (
    <div className="toast" role="group" aria-label="Message" key={t.id}>
      <span>{t.text}</span>
      {t.undo && (
        <button
          className="toast-undo"
          onClick={() => {
            t.undo!()
            dismissToast()
          }}
        >
          Undo
        </button>
      )}
      {t.action && (
        <button
          className="toast-undo"
          onClick={() => {
            t.action!.run()
            dismissToast()
          }}
        >
          {t.action.label}
        </button>
      )}
      <button className="icon" onClick={dismissToast} aria-label="Dismiss">
        <X size={16} />
      </button>
    </div>
  )
}
