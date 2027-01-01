import { Store } from './store'

/** "Review changes" on a finished to-do: what the AI changed in the code (components/ReviewChanges.tsx). This part loads when the app starts. */
export const reviewing = new Store<{ ref: string | null }>({ ref: null })

export const reviewChanges = (noteId: string, aiId: string) => reviewing.set({ ref: `${noteId}:${aiId}` })

/** A ✅ line that names a commit (the server writes it: autoCommit.ts). */
export const namesCommit = (line: string) => /^✅.* · committed [0-9a-f]{7,40} /s.test(line)
