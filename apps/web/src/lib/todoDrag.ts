/**
 * Dragging a to-do (by its ⋯ button) onto a note in the list moves it there
 * (moveToNote.ts). Its own type, so the list can tell while it's dragged over –
 * a drag's data can only be read on drop.
 */
export const TODO_DND = "application/x-nodaro-todo";

export interface TodoDrag {
  fromId: string;
  id: string;
}

export function setTodoDrag(e: DragEvent | React.DragEvent, p: TodoDrag) {
  e.dataTransfer?.setData(TODO_DND, JSON.stringify(p));
  e.dataTransfer?.setData("text/plain", "");
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
}

export function isTodoDrag(e: React.DragEvent) {
  return e.dataTransfer.types.includes(TODO_DND);
}

export function getTodoDrag(e: React.DragEvent): TodoDrag | null {
  try {
    return JSON.parse(e.dataTransfer.getData(TODO_DND)) as TodoDrag;
  } catch {
    return null;
  }
}
