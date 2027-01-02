import { Table2, TextCursorInput } from 'lucide-react'
import type { FolderData } from '@nodaro/core'
import { editFields, openTable, useFields } from '../lib/fields'
import { useFolderAccess } from '../lib/folderLock'

/** In a folder's ⋯ menu: its notes as a table, when they have fields, and which fields they have. */
export function FieldsMenuItems({ folder: f, onDone }: { folder: FolderData; onDone: () => void }) {
  const on = useFields(f.id).length > 0
  if (useFolderAccess().lockedFolder(f.id)) return null
  return (
    <>
      {on && (
        <button onClick={() => (onDone(), openTable(f.id))} title="Its notes in a table, to sort, filter and edit">
          <Table2 size={14} /> Table…
        </button>
      )}
      <button onClick={() => (onDone(), editFields(f.id))} title="What its notes have besides their text: a status, a date, a price…">
        <TextCursorInput size={14} /> Fields…
      </button>
    </>
  )
}
