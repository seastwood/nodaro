import { getNotes, noteDocName, readNote } from '@nodaro/core'
import { api } from './api'
import type { BookRef } from './askChat'
import { attachmentBlob, attachmentUrl } from './attachments'
import { encryptedFolder } from './newItem'
import { isSyncConfigured } from './settings'
import { sync } from './sync'
import { unlockedFolders, workspaceDoc } from './workspace'

/**
 * A book's words, for your AI
 * ===========================
 *
 * The first time something is asked about a book, its text goes to your server (server: bookText.ts),
 * which reads the passages it needs from it. Never from an encrypted folder: nothing readable leaves
 * the device there.
 */

export const isEncryptedNote = (noteId: string): boolean => {
  const m = getNotes(workspaceDoc).get(noteId)
  return sync.modeFor(noteDocName(noteId)).kind === 'sealed' || Boolean(m && encryptedFolder(readNote(m).folderId))
}
/** Why your AI can't read the book in this note; null when it can. */
export function whyNoAi(noteId: string): string | null {
  if (isEncryptedNote(noteId)) return 'This book is in an encrypted folder. Its text never leaves your devices, so your AI can’t read it.'
  if (!isSyncConfigured()) return 'Asking about a book and flash cards use the AI on your Nodaro server: connect one in Settings.'
  return null
}

const sending = new Map<string, Promise<void>>()

/** Have the book's text on the server; throws with why it can't be. */
export function ensureBookText(noteId: string, b: BookRef): Promise<void> {
  const k = `${noteId} ${b.key}`
  const going = sending.get(k)
  if (going) return going
  const p = send(noteId, b).finally(() => sending.delete(k))
  sending.set(k, p)
  return p
}

async function send(noteId: string, b: BookRef) {
  const check = () => {
    const no = whyNoAi(noteId)
    if (no) throw new Error(no)
  }
  check()
  const unlocked = [...unlockedFolders.get().ids]
  const { stored } = await api<{ stored: boolean }>('GET', `/api/books/text?${new URLSearchParams({ note: noteId, book: b.key, unlocked: unlocked.join(',') })}`)
  if (stored) return
  await attachmentUrl(b.attachmentId).catch(() => null)
  const file = await attachmentBlob(b.attachmentId).catch(() => null)
  const { bookKey } = await import('./books')
  if (!file || (await bookKey(file)) !== b.key) throw new Error('This book isn’t on this device. Open it in its note, then ask again.')
  const [{ openBookFile, plain }, { bookText }] = await Promise.all([import('../reader/openBook'), import('../reader/words')])
  const book = await openBookFile(file, b.name)
  try {
    const text = await bookText(book)
    if (!text.passages.length) throw new Error('There’s no text in this book to read: its pages are pictures.')
    // (it may have been moved while it was being read)
    check()
    await api('POST', '/api/books/text', { noteId, book: b.key, attachmentId: b.attachmentId, unlocked, title: b.title, author: plain(book.metadata?.author), ...text })
  } finally {
    book.destroy?.()
  }
}
