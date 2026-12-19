import { Store } from './store'

/**
 * The keys of the encrypted folders unlocked on this device (see sealed.ts
 * in core): only in memory, gone when the folder locks.
 */
export const folderKeys = new Store<{ keys: Map<string, CryptoKey> }>({ keys: new Map() })

export const folderKey = (folderId: string | null | undefined) => (folderId ? (folderKeys.get().keys.get(folderId) ?? null) : null)

export function setFolderKey(folderId: string, key: CryptoKey | null) {
  const keys = new Map(folderKeys.get().keys)
  if (key) keys.set(folderId, key)
  else keys.delete(folderId)
  folderKeys.set({ keys })
}

export function clearFolderKeys() {
  if (folderKeys.get().keys.size) folderKeys.set({ keys: new Map() })
}
