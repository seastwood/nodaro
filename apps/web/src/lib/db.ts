import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { moveLegacyMeta } from './legacyStorage'

/** Local IndexedDB for things that are not Yjs documents. */
interface MetaDB extends DBSchema {
  texts: { key: string; value: { id: string; title: string; text: string; /** the ids of the to-dos in it */ items?: string[] } }
  blobs: { key: string; value: { id: string; blob: Blob; name: string; uploaded: boolean; created?: number; /** a copy no note points at yet: not uploaded */ pending?: boolean } }
}

let dbp: Promise<IDBPDatabase<MetaDB>> | null = null

export function metaDb() {
  dbp ??= openDB<MetaDB>('nodaro-meta', 1, {
    upgrade(db) {
      db.createObjectStore('texts', { keyPath: 'id' })
      db.createObjectStore('blobs', { keyPath: 'id' })
    },
  }).then(async (db) => {
    // what this device kept under the app's old name (Reconnotes)
    await moveLegacyMeta(db).catch((e) => console.warn('Couldn’t move the old local data', e))
    return db
  })
  return dbp
}
