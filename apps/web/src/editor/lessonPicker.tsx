import type { Editor } from '@tiptap/core'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Atom, Brain, FileCode2, X } from 'lucide-react'
import { isLessonFile, MAX_LESSON } from '../lib/lesson'
import { showToast } from '../lib/toast'
import { insertFiles } from './nodes'

const READY_MADE = [
  { name: 'Periodic table game', about: 'Look up the elements, then find them against the clock.', icon: Atom, load: () => import('../lessons/periodic-table.html?raw') },
  { name: 'Explore the brain', about: 'Tap a part to see what it does, then test yourself.', icon: Brain, load: () => import('../lessons/brain.html?raw') },
]

async function put(editor: Editor, file: File) {
  const [id] = await insertFiles(editor, [file])
  if (!id || editor.isDestroyed) return
  editor.commands.command(({ tr }) => {
    tr.doc.descendants((n, pos) => {
      if (n.type.name === 'file' && n.attrs.attachmentId === id) tr.setNodeAttribute(pos, 'play', true)
    })
    return true
  })
}

/** Choose what to add: a lesson that comes with Nodaro, or a web page of your own. */
export function pickLesson(editor: Editor) {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const before = document.activeElement
  const close = () => {
    root.unmount()
    host.remove()
    if (before instanceof HTMLElement) before.focus({ preventScroll: true })
  }
  root.render(
    <Picker
      onClose={close}
      onPick={(file) => {
        close()
        void put(editor, file)
      }}
    />,
  )
}

function Picker({ onClose, onPick }: { onClose: () => void; onPick: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const first = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState('')
  useEffect(() => first.current?.focus(), [])
  const own = (f: File | undefined) => {
    if (!f) return
    if (!isLessonFile(f.name, f.type)) return setError('That isn’t a web page. Choose a file that ends in .html.')
    if (f.size > MAX_LESSON) return setError('That file is too big to play here (25 MB at most).')
    onPick(f)
  }
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Add a lesson or game" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
        <header>
          <h2>Add a lesson or game</h2>
          <button className="icon" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        <div className="lesson-pick">
          {READY_MADE.map(({ name, about, icon: Icon, load }, i) => (
            <button
              key={name}
              ref={i ? undefined : first}
              onClick={() =>
                void load().then(
                  (m) => onPick(new File([m.default], `${name}.html`, { type: 'text/html' })),
                  () => showToast('Couldn’t load that lesson. Try again when you’re online.'),
                )
              }
            >
              <Icon size={24} aria-hidden="true" />
              <span>
                <strong>{name}</strong>
                <small>{about}</small>
              </span>
            </button>
          ))}
          <button onClick={() => input.current?.click()}>
            <FileCode2 size={24} aria-hidden="true" />
            <span>
              <strong>A file of your own…</strong>
              <small>A web page (.html) with everything in the one file. An AI can write one for you.</small>
            </span>
          </button>
          <input ref={input} type="file" accept=".html,.htm,text/html" hidden onChange={(e) => (own(e.target.files?.[0]), (e.target.value = ''))} />
          {error && <p role="alert">{error}</p>}
        </div>
      </div>
    </div>
  )
}
