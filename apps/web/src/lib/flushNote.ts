import { noteDocName } from '@nodaro/core'
import { sync } from './sync'

// apart from ai.ts, which brings in the Markdown parser: recording (meeting.ts) is part of the app's start

/** Make sure the server has our latest edits to this note before asking about it. */
export async function flushNote(noteId: string) {
  const { handle, close } = sync.open(noteDocName(noteId))
  try {
    const start = Date.now()
    while (!handle.synced) {
      if (Date.now() - start > 10_000) throw new Error('Not connected to your server – try again when online.')
      await new Promise((r) => setTimeout(r, 150))
    }
    // give the server's debounced save a moment
    await new Promise((r) => setTimeout(r, 300))
  } finally {
    close()
  }
}
