import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { useWorkspace } from "../lib/workspace";
import { NoteIcon } from "./NoteIcon";
import { moveToNote, type MoveDest } from "../lib/moveToNote";

/**
 * Move to-dos to another note: pick one (a Backlog note is offered first) or
 * make one, and say why they're parked there. The to-dos go to its end, with
 * everything under them; what they wait for stays linked.
 */
export function MoveToNoteDialog({
  fromId,
  ids,
  what,
  onClose,
}: {
  fromId: string;
  ids: string[];
  what: string;
  onClose: () => void;
}) {
  const ws = useWorkspace();
  const [q, setQ] = useState("");
  const [why, setWhy] = useState("");
  const [dest, setDest] = useState<MoveDest | null>(null);
  const [busy, setBusy] = useState(false);
  const from = ws.openNotes.find((n) => n.id === fromId);
  const folderName = (id: string | null) =>
    id ? (ws.folders.find((f) => f.id === id)?.name ?? "") : "";
  const choices = useMemo(() => {
    const t = q.trim().toLowerCase();
    const usable = ws.notes.filter(
      (n) =>
        !n.trashedAt &&
        !n.template &&
        n.id !== fromId &&
        !n.sealedMeta &&
        n.readOnly !== true &&
        !n.file,
    );
    const score = (n: (typeof usable)[number]) =>
      (/backlog|later|someday|parked|on hold/i.test(n.title) ? 0 : 2) +
      (n.folderId === from?.folderId ? 0 : 1);
    return usable
      .filter((n) => !t || n.title.toLowerCase().includes(t))
      .sort((a, b) => score(a) - score(b) || b.updatedAt - a.updatedAt)
      .slice(0, 30);
  }, [ws.notes, q, fromId, from?.folderId]);
  const newTitle = q.trim() || "Backlog";
  const newHere = from?.folderId ?? null;
  // "New note …" only when there isn't one already: not the note the to-do is in
  // (a to-do in "Backlog" isn't offered a new "Backlog"), and – with nothing typed –
  // not when a "Backlog" note exists in any folder (it's listed first instead)
  const live = ws.notes.filter((n) => !n.trashedAt && !n.template);
  const same = (n: { title: string }) =>
    n.title.trim().toLowerCase() === newTitle.toLowerCase();
  const offerNew = !live.some(
    (n) => same(n) && (n.id === fromId || n.folderId === newHere || !q.trim()),
  );
  const inBacklog = from && /backlog|later|someday|parked|on hold/i.test(from.title);
  const chosenId = dest && "noteId" in dest ? dest.noteId : null;
  const go = async () => {
    if (!dest || busy) return;
    setBusy(true);
    await moveToNote(fromId, ids, dest, why);
    onClose();
  };
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog save-note-dialog"
        role="dialog"
        aria-label="Move to another note"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>Move {what} to…</h2>
          <button className="icon" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </header>
        <p className="hint">
          It goes to the end of the note you pick, with everything under it. If
          it waits for another to-do (or another waits for it), that link keeps
          working.
        </p>
        {inBacklog && (
          <p className="hint">
            It’s already in “{from.title}”. Pick another note to move it to.
          </p>
        )}
        <input
          autoFocus
          type="search"
          style={{ fontSize: 16 }}
          placeholder="Find a note, or name a new one"
          value={q}
          onChange={(e) => (setQ(e.target.value), setDest(null))}
        />
        <div className="move-list">
          {offerNew && (
            <button
              className={`move-row${dest && "newTitle" in dest ? " chosen" : ""}`}
              onClick={() => setDest({ newTitle, folderId: newHere })}
            >
              <Plus size={16} />{" "}
              <span className="move-row-name">
                New note “{newTitle}”
                {newHere ? ` in ${folderName(newHere)}` : ""}
              </span>
            </button>
          )}
          {choices.map((n) => (
            <button
              key={n.id}
              className={`move-row${chosenId === n.id ? " chosen" : ""}`}
              onClick={() => setDest({ noteId: n.id })}
            >
              <NoteIcon note={n} size={16} />{" "}
              <span className="move-row-name">{n.title || "Untitled"}</span>
              {n.folderId && (
                <span className="move-row-hint">{folderName(n.folderId)}</span>
              )}
            </button>
          ))}
        </div>
        {dest && (
          <label className="save-note-field">
            <span>
              Why is it going there?{" "}
              <span className="hint">
                (optional – written above it, e.g. “Needs a paid Apple developer
                account”)
              </span>
            </span>
            <input
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void go()}
            />
          </label>
        )}
        <div className="row">
          <button
            className="primary"
            disabled={!dest || busy}
            onClick={() => void go()}
          >
            Move
          </button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
