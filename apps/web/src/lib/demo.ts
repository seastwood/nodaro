import { createFolder } from '@nodaro/core'
import { Store, safeLocalGet, safeLocalSet, useStore } from './store'
import { isSyncConfigured, settings } from './settings'
import { onWorkspaceChange, workspaceDoc } from './workspace'

/**
 * The public demo (server: demo.ts, NODARO_DEMO=1)
 * ================================================
 *
 * A demo server says `demo: true` in its health check and refuses everything
 * else. The app then runs on its own in the visitor's browser (as it does with
 * no server), fills an empty notes list with sample notes once, and shows a
 * banner saying nothing leaves this browser, with "Start over" to wipe it.
 */
const SEEDED = 'nodaro.demoSeeded'

export const demo = new Store<{ on: boolean }>({ on: false })
export const useDemo = () => useStore(demo, (s) => s.on)

/** Ask the server this page came from whether it's the demo (only when the app isn't signed in to a server). */
export async function checkDemo(): Promise<void> {
  if (isSyncConfigured() || typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return
  const info = (await fetch('/api/health', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)) as { demo?: boolean } | null
  if (!info?.demo) return
  // a visitor can't sign in to the demo: keep the app on its own (a token typed in earlier would only be refused)
  if (settings.get().token) settings.set({ token: '' })
  demo.set({ on: true })
  seedOnce()
}

/** The sample notes, once per browser, and only into an empty notes list. */
function seedOnce() {
  if (safeLocalGet<boolean>(SEEDED, false)) return
  let done = false
  const stop = onWorkspaceChange((s) => {
    if (!s.loaded || done) return
    done = true
    queueMicrotask(() => stop())
    if (s.allNotes.length > 0 || safeLocalGet<boolean>(SEEDED, false)) return
    safeLocalSet(SEEDED, true)
    void seed()
  })
}

async function seed() {
  const [{ DEMO_NOTES }, { noteFromMarkdown }] = await Promise.all([import('./demoNotes'), import('./markdownNotes')])
  const folderId = createFolder(workspaceDoc, { name: 'Try Nodaro' })
  // last first: newest-first lists then show "Welcome" at the top
  for (const n of [...DEMO_NOTES].reverse()) await noteFromMarkdown(n.markdown, `${n.title}.md`, folderId)
}

/** Wipe everything this browser keeps for Nodaro and load the demo afresh. */
export async function startOver() {
  try {
    const dbs = (await indexedDB.databases?.()) ?? []
    await Promise.all(
      dbs.map(
        (d) =>
          d.name &&
          new Promise<void>((r) => {
            const q = indexedDB.deleteDatabase(d.name!)
            q.onsuccess = q.onerror = q.onblocked = () => r()
          }),
      ),
    )
  } catch {
    /* an older browser without databases(): the local storage still goes */
  }
  localStorage.clear()
  location.reload()
}
