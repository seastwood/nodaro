import { Package } from 'lucide-react'
import { useFolderAccess } from '../lib/folderLock'
import { makePackageOf } from '../lib/packageAsk'

/** In a folder's ⋯ menu: the folder as one file to give to someone (not one with a password: the file could be read by anyone). */
export function PackageMenuItem({ folderId, onDone }: { folderId: string; onDone: () => void }) {
  const access = useFolderAccess()
  if (access.lockOwner(folderId)) return null
  return (
    <button onClick={() => (onDone(), makePackageOf(folderId))} title="This folder with its notes, cards, quizzes and files as one file, for someone to import into their Nodaro">
      <Package size={14} /> Make a package…
    </button>
  )
}
