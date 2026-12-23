import { Store } from './store'

/** What the board shows: one note's to-dos, a folder's (with its subfolders), or every note's. */
export type BoardTarget = { noteId: string } | { folderId: string } | { all: true }

/** The open board (components/Board.tsx), if any. */
export const board = new Store<{ target: BoardTarget | null }>({ target: null })
export const openBoard = (target: BoardTarget) => board.set({ target })
export const closeBoard = () => board.set({ target: null })
