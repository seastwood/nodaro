import { useMemo } from 'react'
import { fieldsFor, type FieldDef } from '@nodaro/core'
import { Store } from './store'
import { useWorkspace } from './workspace'

/** The open table of a folder's notes, and the window where its fields are chosen (core/noteFields.ts). */
export const fieldsUi = new Store<{ table: string | null; edit: string | null }>({ table: null, edit: null })
export const openTable = (folderId: string | null) => fieldsUi.set({ table: folderId })
export const editFields = (folderId: string | null) => fieldsUi.set({ edit: folderId })

/** The fields this folder's notes have. */
export function useFields(folderId: string | null | undefined): FieldDef[] {
  const { folders } = useWorkspace()
  return useMemo(() => fieldsFor(folders, folderId), [folders, folderId])
}
