import type * as Y from 'yjs'

/**
 * Files that were nowhere to be found when their note left an encrypted folder: another device may
 * still have them, sealed under that folder's key. Kept in the workspace (every device knows), so
 * the key isn't thrown away without asking (see keyNeeds.ts).
 */
export interface LeftFile {
  note: string
  file: string
  /** the folder whose key it's under */
  folder: string
}
/** "<note>:<file>" → the folder */
const map = (ws: Y.Doc) => ws.getMap<string>('leftFiles')

export const leftFiles = (ws: Y.Doc): LeftFile[] =>
  [...map(ws).entries()].map(([k, folder]) => {
    const [note, file] = k.split(':')
    return { note, file, folder }
  })

export function keepLeftFiles(ws: Y.Doc, note: string, folder: string, files: string[]) {
  if (files.length) ws.transact(() => files.forEach((file) => map(ws).set(`${note}:${file}`, folder)))
}

export const forgetLeftFile = (ws: Y.Doc, l: LeftFile) => map(ws).delete(`${l.note}:${l.file}`)
