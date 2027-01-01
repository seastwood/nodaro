import { Store } from './store'

/** The note, or the folder read in order, being presented (components/Present.tsx). This part loads when the app starts. */
export const presenting = new Store<{ of: { kind: 'note' | 'folder'; id: string } | null }>({ of: null })

export function openPresent(kind: 'note' | 'folder', id: string) {
  // (asked for within the tap, or the browser says no; an iPhone has none)
  void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.catch(() => {})
  presenting.set({ of: { kind, id } })
}
export function closePresent() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  presenting.set({ of: null })
}
