import * as Y from "yjs";
import {
  getContent,
  getNotes,
  itemsById,
  moveItems,
  noteDocName,
  readNote,
  updateNote,
} from "@nodaro/core";
import { sync } from "./sync";
import { fillNewNote, placeFor } from "./newItem";
import { noteDetails, workspaceDoc } from "./workspace";
import { refuseIfReadOnly } from "./readOnly";
import { showToast } from "./toast";

/**
 * Move to-dos to another note (core/moveItems.ts): to the end of a note you pick
 * or make ("Backlog"), with the reason they're parked there – with Undo.
 */

const ORIGIN = { moveToNote: true };

export type MoveDest =
  { noteId: string } | { newTitle: string; folderId: string | null };

/** Move the to-dos with these ids (with what's under them) from a note to another. Returns how many went. */
export async function moveToNote(
  fromId: string,
  ids: string[],
  dest: MoveDest,
  why = "",
): Promise<number> {
  if (refuseIfReadOnly(fromId)) return 0;
  const fromMeta = getNotes(workspaceDoc).get(fromId);
  if (!fromMeta) return 0;
  const from = readNote(fromMeta);
  let madeId: string | null = null;
  let toId: string;
  if ("noteId" in dest) toId = dest.noteId;
  else {
    try {
      toId = await fillNewNote(
        {
          folderId: dest.folderId,
          title: dest.newTitle.trim() || "Backlog",
          place: placeFor(dest.folderId),
        },
        () => {}, // (its title goes in with the to-dos)
      );
    } catch (e) {
      showToast(`Couldn’t move it: ${(e as Error).message}`);
      return 0;
    }
    madeId = toId;
  }
  if (toId === fromId) return 0;
  if (!madeId && refuseIfReadOnly(toId)) return 0;
  const to = noteDetails(toId)!;
  const toTitle =
    "newTitle" in dest ? dest.newTitle.trim() || "Backlog" : to.title;
  const src = sync.open(noteDocName(fromId));
  const dst = sync.open(noteDocName(toId));
  const undos: Y.UndoManager[] = [];
  let closed = false;
  const closeAll = () => {
    if (closed) return;
    closed = true;
    undos.forEach((u) => u.destroy());
    src.close();
    dst.close();
  };
  try {
    await Promise.all([src.handle.loaded, dst.handle.loaded]);
    // locked: what's put in one would be lost
    if ([src, dst].some((n) => n.handle.mode.kind === "sealed" && !n.handle.sealed))
      throw new Error("That note is in a locked folder. Unlock it first.");
    const items = itemsById(src.handle.doc, ids);
    if (!items.length) {
      closeAll();
      showToast("That to-do isn’t in the note any more");
      return 0;
    }
    undos.push(
      new Y.UndoManager(getContent(dst.handle.doc), {
        trackedOrigins: new Set([ORIGIN]),
        captureTimeout: 0,
      }),
    );
    undos.push(
      new Y.UndoManager(getContent(src.handle.doc), {
        trackedOrigins: new Set([ORIGIN]),
        captureTimeout: 0,
      }),
    );
    const n = moveItems(
      { doc: src.handle.doc, id: fromId, title: from.title },
      { doc: dst.handle.doc, id: toId, title: toTitle },
      items,
      why,
      ORIGIN,
    );
    let undone = false;
    const timer = setTimeout(closeAll, 30_000);
    showToast(
      `Moved ${n === 1 ? "the to-do" : `${n} to-dos`} to “${toTitle || "Untitled"}”`,
      () => {
        if (undone) return;
        undone = true;
        clearTimeout(timer);
        undos.forEach((u) => u.undo());
        if (madeId) updateNote(workspaceDoc, madeId, { trashedAt: Date.now() });
        setTimeout(closeAll, 2000);
      },
      8000,
    );
    return n;
  } catch (e) {
    closeAll();
    if (madeId) updateNote(workspaceDoc, madeId, { trashedAt: Date.now() });
    showToast(`Couldn’t move it: ${(e as Error).message}`);
    return 0;
  }
}
