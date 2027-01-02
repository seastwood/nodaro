/** Dragging notes out of the side panel: onto a folder (the list's rows) or into a note's text, as a link. */

/** the list's own drag: folders and notes, which folders, Archive and Recently Deleted take */
export const DND_TYPE = 'application/x-nodaro'
export const FOLDER_DND_TYPE = 'application/x-nodaro-folder'
/** a note that can only be linked (pinned, search results, recently opened): dropping it never moves it */
const LINK_DND_TYPE = 'application/x-nodaro-link'

export interface DragPayload {
  kind: 'folder' | 'note'
  id: string
  /** several selected notes dragged together */
  ids?: string[]
}

export function setLinkDrag(e: { dataTransfer: DataTransfer }, noteId: string) {
  e.dataTransfer.setData(LINK_DND_TYPE, noteId)
  e.dataTransfer.effectAllowed = 'copyLink'
}

/** Is this a drag that may carry notes? (while dragging only the types can be read) */
export function mayDragNotes(data: DataTransfer | null): boolean {
  const types = Array.from(data?.types ?? [])
  return types.includes(LINK_DND_TYPE) || (types.includes(DND_TYPE) && !types.includes(FOLDER_DND_TYPE))
}

/** The notes dropped (none: something else was dragged). */
export function draggedNotes(data: DataTransfer | null): string[] {
  if (!data || !mayDragNotes(data)) return []
  const one = data.getData(LINK_DND_TYPE)
  if (one) return [one]
  try {
    const p = JSON.parse(data.getData(DND_TYPE)) as DragPayload
    return p.kind === 'note' ? (p.ids ?? [p.id]) : []
  } catch {
    return []
  }
}

/** For a node view that keeps events to itself: all but a note dragged onto it, which drops beside it. */
export const stopAllButNoteDrag = ({ event }: { event: Event }) => !(/^(drag(enter|over)|drop)$/.test(event.type) && mayDragNotes((event as DragEvent).dataTransfer))
