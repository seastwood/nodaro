import { useEffect, useRef, useState } from 'react'
import { Bot, RotateCw, Save } from 'lucide-react'
import { EditorView, basicSetup } from 'codemirror'
import { Compartment, EditorState } from '@codemirror/state'
import { keymap } from '@codemirror/view'
import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { oneDark } from '@codemirror/theme-one-dark'
import { projectUrl, wapi, type FileData } from '../../lib/workspaceApi'

/**
 * A file of the project: read, edited and saved (refused when it changed on
 * the server meanwhile – Claude or a terminal may be at work on it too). A
 * selection, or the whole file, can be handed to Claude in a terminal tab.
 */

export function CodeTab({
  project,
  repo = null,
  path,
  visible,
  onDirty,
  onSendToAi,
  ai,
}: {
  project: string
  /** one of its other repositories; null: the main one */
  repo?: { id: string; dir: string } | null
  path: string
  visible: boolean
  onDirty: (dirty: boolean) => void
  /** "@path#L3-9 " typed into a terminal running Claude */
  onSendToAi: (ref: string) => void
  /** the AI this project works with, by name */
  ai: string
}) {
  const host = useRef<HTMLDivElement | null>(null)
  const view = useRef<EditorView | null>(null)
  const saved = useRef('')
  const mtime = useRef<number | null>(null)
  const [file, setFile] = useState<FileData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [sel, setSel] = useState<{ from: number; to: number } | null>(null)
  const lang = useRef(new Compartment())

  const load = async () => {
    setError(null)
    setStatus(null)
    try {
      const f = await wapi<FileData>('GET', projectUrl(project, repo?.id, 'file', { path }))
      setFile(f)
      mtime.current = f.mtime
      saved.current = f.content ?? ''
      const v = view.current
      if (v && f.content !== null) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: f.content } })
      setDirty(false)
      onDirty(false)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const save = async () => {
    const v = view.current
    if (!v) return
    setStatus('Saving…')
    try {
      const text = v.state.doc.toString()
      const r = await wapi<{ mtime: number }>('PUT', projectUrl(project, repo?.id, 'file', { path }), { content: text, mtime: mtime.current })
      mtime.current = r.mtime
      saved.current = text
      setDirty(false)
      onDirty(false)
      setStatus('Saved')
      // a preview of plain files shows it straight away (PreviewTab.tsx)
      window.dispatchEvent(new CustomEvent('nodaro:file-saved', { detail: { project } }))
      setTimeout(() => setStatus((s) => (s === 'Saved' ? null : s)), 1500)
    } catch (e) {
      setStatus(`❌ ${(e as Error).message}`)
    }
  }
  const saveRef = useRef(save)
  saveRef.current = save

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, repo?.id, path])

  // the editor, once there's text to show
  useEffect(() => {
    if (!host.current || !file || file.content === null || view.current) return
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: file.content,
        extensions: [
          basicSetup,
          oneDark,
          lang.current.of([]),
          EditorView.lineWrapping,
          keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (void saveRef.current(), true) }]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              const d = u.state.doc.toString() !== saved.current
              setDirty(d)
              onDirty(d)
            }
            if (u.selectionSet || u.docChanged) {
              const r = u.state.selection.main
              setSel(r.empty ? null : { from: r.from, to: r.to })
            }
          }),
        ],
      }),
    })
    view.current = v
    // its language, loaded when needed
    const desc = LanguageDescription.matchFilename(languages, path)
    if (desc) void desc.load().then((support) => v.dispatch({ effects: lang.current.reconfigure(support) }))
    return () => {
      v.destroy()
      view.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file === null || file.content === null])

  const send = () => {
    const v = view.current
    // (Claude starts in the main repository: a file of another one goes by its full path)
    let ref = repo ? `@${repo.dir}/${path}` : `@${path}`
    if (v && sel) {
      const a = v.state.doc.lineAt(sel.from).number
      const b = v.state.doc.lineAt(sel.to).number
      ref += a === b ? `#L${a}` : `#L${a}-${b}`
    }
    onSendToAi(`${ref} `)
  }

  return (
    <div className="ws-code" style={{ display: visible ? undefined : 'none' }}>
      <div className="ws-code-bar">
        <span className="ws-code-path" title={path}>
          {path}
          {dirty && ' •'}
        </span>
        {status && <span className="ws-code-status">{status}</span>}
        <button onClick={send} title={sel ? `Send the selected lines to ${ai}` : `Send this file to ${ai}`}>
          <Bot size={14} /> {sel ? `Lines to ${ai}` : `To ${ai}`}
        </button>
        <button onClick={() => void load()} title="Reload from the server">
          <RotateCw size={14} />
        </button>
        <button className={dirty ? 'primary' : undefined} onClick={() => void save()} disabled={!dirty} title="Save (⌘S)">
          <Save size={14} /> Save
        </button>
      </div>
      {error && <p className="ws-empty">❌ {error}</p>}
      {file?.binary && <p className="ws-empty">This file isn’t text ({Math.round(file.size / 1024)} KB).</p>}
      {file?.tooBig && <p className="ws-empty">This file is too big to open here ({(file.size / 1024 / 1024).toFixed(1)} MB). Open it in a terminal tab.</p>}
      <div className="ws-code-editor" ref={host} />
    </div>
  )
}
