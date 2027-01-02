import { apiUrl, authHeaders, isSyncConfigured } from './settings'
import { BOOK_KINDS, isBookFile } from './bookFile'
import { listFolders } from '@nodaro/core'
import { exactCopyIn, importLocal, isZip, readZip, restoreExact, zipIsPrivate } from './importLocal'
import { encryptedFolder, placeFor } from './newItem'
import { askToImport } from './packageAsk'
import { sync } from './sync'

export interface ImportOutcome {
  notes: number
  noteIds: string[]
  /** files that couldn't be read as notes (kept as files instead) */
  skipped: string[]
  /** …because an encrypted folder is involved, so the server wasn't sent them to read */
  sealed: string[]
  errors: string[]
  /** the folders made of Nodaro packages */
  packages?: string[]
  /** what updating a folder with a newer package did, in words */
  updated?: string[]
  /** a package was looked at and not imported */
  cancelled?: boolean
}

/**
 * Import files as notes – Markdown, a zip of it, or a document (Word, Excel, PowerPoint,
 * Pages, PDF, RTF, HTML, CSV, text…), in `folderId` (or not in a folder). The server reads them.
 * A book (EPUB…) becomes a note with the book in it.
 * Into an encrypted folder nothing goes to the server to be read: Markdown and zips are read here,
 * and other documents kept as (encrypted) files.
 */
export async function importFiles(all: File[], folderId: string | null = null): Promise<ImportOutcome> {
  const out: ImportOutcome = { notes: 0, noteIds: [], skipped: [], sealed: [], errors: [] }
  // books stay books, to read (lib/books.ts); a single one opens in the reader
  let files = all.filter((f) => !isBookFile(f.name, f.type))
  for (const f of all.filter((f) => !files.includes(f))) {
    try {
      const { importBook } = await import('./books')
      out.noteIds.push(await importBook(f, folderId, all.length === 1))
      out.notes++
    } catch (e) {
      out.errors.push(`${f.name}: ${(e as Error).message}`)
    }
  }
  // packages (lib/packages.ts) are read here, and only imported once you've seen what's in them
  const packed = new Set<File>()
  for (const f of files) {
    try {
      const entries = (await isZip(f)) ? await readZip(f).catch(() => null) : null
      if (!entries) continue
      const { importPackage, packageIn, readPackage } = await import('./packages')
      if (packageIn(entries) === null) continue
      packed.add(f)
      const pack = await readPackage(entries)
      const answer = await askToImport(pack, folderId)
      if (!answer) {
        out.cancelled = true
        continue
      }
      if (typeof answer === 'string') {
        const { updateFromPackage, updateSummary } = await import('./packageUpdate')
        const r = await updateFromPackage(pack, answer)
        out.noteIds.push(...r.noteIds)
        out.updated = [...(out.updated ?? []), updateSummary(r, 'done')]
        continue
      }
      const r = await importPackage(pack, folderId)
      out.notes += r.noteIds.length
      out.noteIds.push(...r.noteIds)
      out.packages = [...(out.packages ?? []), pack.manifest.folders[0].name]
    } catch (e) {
      packed.add(f)
      out.errors.push(`${f.name}: ${(e as Error).message}`)
    }
  }
  files = files.filter((f) => !packed.has(f))
  // no server: Markdown and zips are read here (a backup from iCloud Drive, say); other documents are kept as files
  const here = async (f: File, kept: string[]) => {
    const r = await importLocal([f], folderId)
    out.notes += r.notes
    out.noteIds.push(...r.noteIds)
    kept.push(...r.skipped)
  }
  if (!isSyncConfigured()) {
    for (const f of files) {
      try {
        await here(f, out.skipped)
      } catch (e) {
        out.errors.push(`${f.name}: ${(e as Error).message}`)
      }
    }
    return out
  }
  for (const f of files) {
    try {
      // a Nodaro backup is restored exactly, here (it syncs up from here): what moving from the
      // app on its own to a server is
      if (await isZip(f)) {
        const entries = await readZip(f).catch(() => null)
        if (entries && exactCopyIn(entries) !== null) {
          const ids = await restoreExact(entries)
          out.notes += ids.length
          out.noteIds.push(...ids)
          continue
        }
        // (can't tell where its files would go: not sent when that could be an encrypted folder)
        if (!entries && listFolders(sync.workspace.doc).some((x) => encryptedFolder(x.id))) throw new Error('That zip couldn’t be read.')
        // (one of its folders may be an encrypted one here)
        if (entries && zipIsPrivate(entries, folderId)) {
          await here(f, out.sealed)
          continue
        }
      }
      if (placeFor(folderId)) {
        await here(f, out.sealed)
        continue
      }
      const res = await fetch(apiUrl(`/api/import${folderId ? `?folderId=${encodeURIComponent(folderId)}` : ''}`), {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': f.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) },
        body: f,
      })
      const body = (await res.json().catch(() => ({}))) as { notes?: number; noteIds?: string[]; skipped?: string[]; error?: string }
      if (!res.ok) throw new Error(body.error ?? `Server error ${res.status}`)
      out.notes += body.notes ?? 0
      out.noteIds.push(...(body.noteIds ?? []))
      out.skipped.push(...(body.skipped ?? []))
    } catch (e) {
      out.errors.push(`${f.name}: ${(e as Error).message}`)
    }
  }
  return out
}

/** What happened, in a line or two. */
export function importSummary(r: ImportOutcome): string {
  return (
    [
      r.notes ? `✅ Imported ${r.notes} note${r.notes === 1 ? '' : 's'}${r.packages?.length ? `. The package is in the folder ${r.packages.map((p) => `“${p}”`).join(', ')}` : ''}.` : '',
      ...(r.updated ?? []),
      r.skipped.length
        ? `⚠️ Kept as file${r.skipped.length === 1 ? '' : 's'} (couldn’t be read as a note): ${r.skipped.join(', ')}. ${isSyncConfigured() ? 'Installing LibreOffice on your Nodaro server lets it read older Office files and Pages, Numbers and Keynote.' : 'Reading documents (Word, PDF…) as notes needs a Nodaro server; Markdown and zips of it are read on this device.'}`
        : '',
      r.sealed.length
        ? `🔒 Kept as file${r.sealed.length === 1 ? '' : 's'}, not made into notes: ${r.sealed.join(', ')}. That needs your server to read them, and nothing going into an encrypted folder is sent there readable.`
        : '',
      ...r.errors.map((e) => `❌ ${e}`),
    ]
      .filter(Boolean)
      .join('\n') || (r.cancelled ? 'Nothing was imported.' : 'Nothing to import.')
  )
}

/** Every kind of file the import reads as a note (any other file is kept as a file). */
export const IMPORT_KINDS = 'Word, Excel, PowerPoint, Pages, Numbers, Keynote, OpenDocument, PDF, RTF, HTML, CSV, Markdown and text'

/** …and the books it takes, to read in the app. */
export { BOOK_KINDS }
