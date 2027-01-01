import type { FolderData, NoteData } from './schema'
import type { FolderRule } from './workspace'

/**
 * The archive
 * ===========
 *
 * Notes and folders you're done with but want to keep. They stay whole, where they were, and can still be
 * opened, linked to and searched on purpose, but they're left out of everything else: lists, tasks,
 * reminders, flash cards, books, Ask, AI apps and shared links.
 *
 * A note or folder is archived by its own `archivedAt`; a folder takes everything in it along
 * (folderRules' `archivedBy`), also what's added later. So nothing inside it changes, and taking the folder
 * out puts all of it back. What's in Recently Deleted isn't in the archive.
 *
 * Anything that goes through your notes asks here (`noteArchived`, `folderArchived`); don't read
 * `archivedAt` by itself for that.
 */
type Rules = ReadonlyMap<string, FolderRule>

export const folderArchived = (folderId: string | null | undefined, rules: Rules): boolean => Boolean(folderId && rules.get(folderId)?.archivedBy)

export const noteArchived = (n: Pick<NoteData, 'archivedAt' | 'trashedAt' | 'folderId'>, rules: Rules): boolean => !n.trashedAt && (Boolean(n.archivedAt) || folderArchived(n.folderId, rules))

/** The folders in use: not deleted, not in the archive. */
export const foldersInUse = (folders: FolderData[], rules: Rules): FolderData[] => folders.filter((f) => !f.trashedAt && !folderArchived(f.id, rules))
