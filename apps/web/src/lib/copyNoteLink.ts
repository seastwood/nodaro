import { Capacitor } from '@capacitor/core'
import { linkAddress } from '@nodaro/core'
import { settings } from './settings'
import { workspaceDoc } from './workspace'

/** The address this device reaches Nodaro at now. In the native app, the server's. */
export const addressNow = () => (Capacitor.isNativePlatform() ? settings.get().serverUrl.replace(/\/$/, '') : location.origin + location.pathname.replace(/\/$/, ''))

/** The web address that opens a note (appLinks handles #note=ID): at the address you chose for links, else the one in use now. */
export function noteUrl(id: string): string {
  return `${linkAddress(workspaceDoc) ?? addressNow()}/#note=${id}`
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Put a link to a note on the clipboard: pasted into a note it becomes a note link
 * (span[data-note-link], which NoteLink's parseHTML takes); anywhere else it's the note's web address.
 */
export async function copyNoteLink(id: string, title: string): Promise<void> {
  await copyLink(noteUrl(id), `<span data-note-link="${esc(id)}">${esc(title || 'Note')}</span>`)
}

/** The same for one to-do: a to-do link in a note, elsewhere a web address that goes to it wherever it is then. */
export async function copyItemLink(noteId: string, aiId: string, label: string, title: string): Promise<void> {
  const html = `<span data-note-link="${esc(noteId)}" title="${esc(title)}" label="${esc(label)}" item="${esc(aiId)}" auto="true">${esc(label)}</span>`
  await copyLink(`${noteUrl(noteId)}&item=${aiId}`, html)
}

/** The same for a heading in a note: the note opens at the words in `find`. */
export async function copyHeadingLink(noteId: string, title: string, heading: string, words: string): Promise<void> {
  const html = `<span data-note-link="${esc(noteId)}" title="${esc(title)}" label="${esc(`${title} › ${heading}`)}" find="${esc(words)}">${esc(`${title} › ${heading}`)}</span>`
  // (also what encodeURIComponent leaves: at the end of an address, a dot or bracket is taken for the sentence's)
  const find = encodeURIComponent(words).replace(/[.!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  await copyLink(`${noteUrl(noteId)}&find=${find}`, html)
}

export async function copyFolderLink(id: string, name: string): Promise<void> {
  const base = linkAddress(workspaceDoc) ?? addressNow()
  const url = base ? `${base}/#folder=${id}` : `nodaro://folder?id=${id}`
  await copyLink(url, `<a href="${esc(url)}">${esc(name || 'Folder')}</a>`)
}

async function copyLink(url: string, html: string): Promise<void> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([url], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })])
  } catch {
    await navigator.clipboard.writeText(url)
  }
}
