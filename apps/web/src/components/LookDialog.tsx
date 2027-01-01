import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Folder, NotebookTabs, X } from 'lucide-react'
import { createFolder, updateFolder, updateNote } from '@nodaro/core'
import { useWorkspace, workspaceDoc } from '../lib/workspace'
import { openFolder } from '../lib/folderFold'
import { FOLDER_ICONS, LOOK_COLORS, LOOK_GRADIENTS, TintIcon, TintText, WORKSPACE_COLOR, gradient, gradientEnds, shownEnds } from '../lib/folderLook'

/** what's being edited: a folder, a new folder in another one, or a note's title colour */
export type LookTarget = { kind: 'folder'; id: string } | { kind: 'new'; parentId: string | null } | { kind: 'note'; id: string }

/** a colour as #rrggbb, for the system's colour picker */
const asHex = (color: string) => {
  const name = /^var\((--[\w-]+)\)$/.exec(color)?.[1]
  return name ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#808080' : color
}

/** A folder's name, colour and icon, or the colour of a note's title. */
export function LookDialog({ target, onClose }: { target: LookTarget; onClose: () => void }) {
  const ws = useWorkspace()
  const folder = target.kind === 'folder' ? ws.folders.find((f) => f.id === target.id) : undefined
  const note = target.kind === 'note' ? ws.openNotes.find((n) => n.id === target.id) : undefined
  const isNote = target.kind === 'note'
  const isWorkspace = Boolean(folder && folder.id === ws.workspaceFolder)
  const [name, setName] = useState(folder?.name ?? '')
  const [color, setColor] = useState<string | null>((isNote ? note?.color : folder?.color) ?? null)
  const [mode, setMode] = useState<'solid' | 'gradient'>(gradientEnds(color) ? 'gradient' : 'solid')
  const [icon, setIcon] = useState<string | null>(folder?.icon ?? null)
  if ((target.kind === 'folder' && !folder) || (isNote && !note)) return null

  const own = color?.startsWith('#') ? color : null
  const title = isNote ? 'Title colour' : target.kind === 'new' ? 'New subfolder' : folder?.kind === 'binder' ? 'Edit binder' : 'Edit folder'
  const shown = color ?? (isWorkspace ? WORKSPACE_COLOR : null)
  const ends = gradientEnds(color)
  const ownGradient = Boolean(ends && !LOOK_GRADIENTS.some((g) => g.color === color))
  // where a gradient of your own starts from: the one picked, or the single colour picked
  const from: [string, string] = ends ?? [color ?? 'var(--tc-purple)', color === 'var(--tc-blue)' ? 'var(--tc-teal)' : 'var(--tc-blue)']
  const Default = folder?.kind === 'binder' ? NotebookTabs : Folder
  const Icon = (icon && FOLDER_ICONS[icon]) || Default

  const save = () => {
    if (target.kind === 'note') updateNote(workspaceDoc, target.id, { color })
    else if (target.kind === 'folder') updateFolder(workspaceDoc, target.id, { name: name.trim() || folder!.name, color, icon })
    else
      workspaceDoc.transact(() => {
        const id = createFolder(workspaceDoc, { name: name.trim() || 'New Folder', parentId: target.parentId })
        if (color || icon) updateFolder(workspaceDoc, id, { color, icon })
        if (target.parentId) openFolder(target.parentId)
      })
    onClose()
  }

  return createPortal(
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog look-dialog"
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        onSubmit={(e) => (e.preventDefault(), save())}
      >
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        <div className="look-preview">
          {!isNote && <TintIcon icon={Icon} color={shown} size={22} />}
          <span>
            <TintText color={shown}>{isNote ? note!.title || 'New Note' : name.trim() || 'New Folder'}</TintText>
          </span>
        </div>
        {!isNote && (
          <label>
            Name
            <input value={name} autoFocus={target.kind === 'new'} placeholder="New Folder" onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        {isWorkspace && (
          <p className="hint">Your projects’ notes go in this folder. Renaming, moving or recolouring it is safe: Nodaro and your AI apps know it by its id, not its name.</p>
        )}
        <div className="accent-pick">
          <span>Colour</span>
          <div className="segmented" role="group" aria-label="Kind of colour">
            {(['solid', 'gradient'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
                {m === 'solid' ? 'Solid' : 'Gradient'}
              </button>
            ))}
          </div>
          <div className="accent-swatches" role="radiogroup" aria-label="Colour">
            <button type="button" role="radio" aria-checked={!color} className={`accent-own${!color ? ' on' : ''}`} onClick={() => setColor(null)}>
              Default
            </button>
            {(mode === 'solid' ? LOOK_COLORS : LOOK_GRADIENTS).map((c) => (
              <button
                key={c.color}
                type="button"
                role="radio"
                aria-checked={color === c.color}
                aria-label={c.label}
                title={c.label}
                className={`accent-swatch${color === c.color ? ' on' : ''}`}
                style={{ background: mode === 'solid' ? c.color : `linear-gradient(135deg, ${shownEnds(c.color)?.join(', ')})` }}
                onClick={() => setColor(c.color)}
              />
            ))}
            {mode === 'solid' && (
              <label className={`accent-swatch accent-custom${own ? ' on' : ''}`} title="Pick any colour">
                <input type="color" aria-label="Pick any colour" value={own ?? '#2fb3a3'} onChange={(e) => setColor(e.target.value)} />
              </label>
            )}
          </div>
          {mode === 'gradient' && (
            <div className={`look-own${ownGradient ? ' on' : ''}`}>
              <span>Your own</span>
              {(['First colour', 'Second colour'] as const).map((label, i) => (
                <label key={label} className="accent-swatch accent-custom" title={label} style={{ background: from[i] }}>
                  <input
                    type="color"
                    aria-label={label}
                    value={asHex(from[i])}
                    onChange={(e) => setColor(i === 0 ? gradient(e.target.value, from[1]) : gradient(from[0], e.target.value))}
                  />
                </label>
              ))}
            </div>
          )}
        </div>
        {!isNote && (
          <div className="accent-pick">
            <span>Icon</span>
            <div className="look-icons" role="radiogroup" aria-label="Icon">
              {[null, ...Object.keys(FOLDER_ICONS).filter((k) => k !== 'folder' || folder?.kind === 'binder')].map((k) => {
                const I = k ? FOLDER_ICONS[k] : Default
                return (
                  <button key={k ?? ''} type="button" role="radio" aria-checked={icon === k} aria-label={k ?? 'Default'} title={k ?? 'Default'} className={icon === k ? 'on' : ''} onClick={() => setIcon(k)}>
                    <I size={19} />
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <div className="row">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary">
            {target.kind === 'new' ? 'Create' : 'Save'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
