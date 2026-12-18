/**
 * The app was called Reconnotes before it became Nodaro. What a device saved under the
 * old names moves to the new ones, so nothing is lost:
 *  - localStorage / sessionStorage keys "reconnotes.…" / "reconnotes:…" → "nodaro.…" (now, before
 *    anything reads them: main.tsx imports this first);
 *  - each note's IndexedDB copy "reconnotes:<doc>" is read into "nodaro:<doc>" as it opens (sync.ts);
 *  - "reconnotes-meta" (texts, unsent attachments) is copied into "nodaro-meta" (db.ts).
 * An old database is deleted only after its contents were written to the new one.
 */
import { openDB, deleteDB } from 'idb'

const OLD = /^reconnotes([.:].*)$/

function moveKeys(store: Storage | undefined) {
  if (!store) return
  try {
    const keys: string[] = []
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (k && OLD.test(k)) keys.push(k)
    }
    for (const k of keys) {
      const nk = 'nodaro' + OLD.exec(k)![1]
      if (store.getItem(nk) === null) store.setItem(nk, store.getItem(k)!)
      store.removeItem(k)
    }
  } catch {
    /* storage not available (private mode): nothing saved there to move */
  }
}

moveKeys(typeof localStorage === 'undefined' ? undefined : localStorage)
moveKeys(typeof sessionStorage === 'undefined' ? undefined : sessionStorage)

let names: Promise<Set<string>> | null = null
/** The device's IndexedDB databases with the old name, once (empty where the browser can't list them). */
function legacyDbs(): Promise<Set<string>> {
  names ??= (async () => {
    try {
      const all = (await indexedDB.databases?.()) ?? []
      return new Set(all.map((d) => d.name ?? '').filter((n) => n.startsWith('reconnotes')))
    } catch {
      return new Set<string>()
    }
  })()
  return names
}

/** The old name of a note's IndexedDB copy, if this device still has one. */
export async function legacyDocDb(name: string): Promise<string | null> {
  const old = `reconnotes:${name}`
  return (await legacyDbs()).has(old) ? old : null
}

/** Delete an old database once its contents are safely in the new one (a little later, so the new writes are committed). */
export function dropLegacyDb(name: string) {
  setTimeout(() => {
    void legacyDbs().then((s) => s.delete(name))
    indexedDB.deleteDatabase(name)
  }, 5000)
}

/** Copy the old "reconnotes-meta" database into the new one (rows the new one doesn't have yet). */
export async function moveLegacyMeta(db: import('idb').IDBPDatabase<any>) {
  if (!(await legacyDbs()).has('reconnotes-meta')) return
  const old = await openDB('reconnotes-meta')
  try {
    for (const store of ['texts', 'blobs'] as const) {
      if (!old.objectStoreNames.contains(store)) continue
      const rows = await old.getAll(store)
      const tx = db.transaction(store, 'readwrite')
      for (const row of rows) if (!(await tx.store.get(row.id))) await tx.store.put(row)
      await tx.done
    }
  } finally {
    old.close()
  }
  await deleteDB('reconnotes-meta')
  ;(await legacyDbs()).delete('reconnotes-meta')
}
