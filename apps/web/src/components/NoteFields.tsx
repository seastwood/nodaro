import { useEffect, useState } from 'react'
import type * as Y from 'yjs'
import { SlidersHorizontal, Table2 } from 'lucide-react'
import { FIELDS_FIELD, noteFields } from '@nodaro/core'
import { fieldText, setNoteField } from '@nodaro/core/fields'
import { editFields, openTable, useFields } from '../lib/fields'
import { FieldInput } from './FieldInput'

/** A note's values for its folder's fields, under its title (editor/fieldsPlace.ts puts it there). */
export default function NoteFields({ doc, noteId, folderId, readOnly, onOpenNote }: { doc: Y.Doc; noteId: string; folderId: string | null; readOnly: boolean; onOpenNote: (noteId: string) => void }) {
  const defs = useFields(folderId)
  const [values, setValues] = useState(() => noteFields(doc))
  useEffect(() => {
    const m = doc.getMap(FIELDS_FIELD)
    const read = () => setValues(noteFields(doc))
    read()
    m.observe(read)
    return () => m.unobserve(read)
  }, [doc])
  const shown = readOnly ? defs.filter((d) => fieldText(d, values[d.id])) : defs
  if (!shown.length) return null
  return (
    <div className="note-fields" role="group" aria-label="Fields">
      {shown.map((d) => (
        <div key={d.id} className="note-field">
          <span className="note-field-name" title={d.name} aria-hidden>
            {d.name}
          </span>
          <FieldInput def={d} value={values[d.id]} noteId={noteId} readOnly={readOnly} onOpenNote={onOpenNote} onChange={(v) => setNoteField(doc, d, v)} />
        </div>
      ))}
      <div className="note-fields-tools">
        <button type="button" onClick={() => openTable(folderId)} title="This folder’s notes in a table" aria-label="Open the table">
          <Table2 size={15} aria-hidden />
        </button>
        <button type="button" onClick={() => editFields(folderId)} title="Choose the fields of this folder’s notes" aria-label="Choose fields">
          <SlidersHorizontal size={15} aria-hidden />
        </button>
      </div>
    </div>
  )
}
