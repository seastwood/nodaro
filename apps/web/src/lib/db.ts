import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { moveLegacyMeta } from './legacyStorage'

/** Local IndexedDB for things that are not Yjs documents. */
interface MetaDB extends DBSchema {
  texts: { key: string; value: { id: string; title: string; text: string; /** the ids of the to-dos in it */ items?: string[]; /** when each of its flash cards is due (0: new); not there: not counted yet */ cards?: number[]; /** how many words are typed in it; not there: not counted yet */ words?: number; /** how many highlights and saved words it has; not there: not counted yet */ marks?: [number, number] } }
  blobs: { key: string; value: { id: string; blob: Blob; name: string; uploaded: boolean; created?: number; /** a copy no note points at yet: not uploaded */ pending?: boolean } }
}

let dbp: Promise<IDBPDatabase<MetaDB>> | null = null

/** Open it anew the next time it's needed: this connection doesn't answer. */
export const reopenMetaDb = () => void (dbp = null)

export function metaDb() {
  dbp ??= openDB<MetaDB>('nodaro-meta', 1, {
    upgrade(db) {
      db.createObjectStore('texts', { keyPath: 'id' })
      db.createObjectStore('blobs', { keyPath: 'id' })
    },
    // (iOS can drop the connection while the app is in the background: the next use opens a new one)
    terminated() {
      dbp = null
    },
  }).then(async (db) => {
    // what this device kept under the app's old name (Reconnotes)
    await moveLegacyMeta(db).catch((e) => console.warn('Couldn’t move the old local data', e))
    return db
  })
  const opening = dbp
  opening.catch(() => {
    if (dbp === opening) dbp = null
  })
  return dbp
}
