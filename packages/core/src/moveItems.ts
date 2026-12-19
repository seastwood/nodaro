import * as Y from "yjs";
import { getContent } from "./schema";
import { AI_ATTRS, parseAfter } from "./aiTasks";

/**
 * Moving to-dos to another note
 * =============================
 *
 * A to-do list grows messy: some to-dos can't be done for a while (they wait
 * for a paid Apple developer account, say). Any to-do – yours or one for AI –
 * can be moved, with everything under it, to the end of another note (a
 * "Backlog" note, say), under a "From [[source]]" line and, when you give one,
 * the reason they're parked there ("Why: …").
 *
 * The "comes after" links (aiAfter) are kept: an id in the same note is stored
 * bare and one in another note as "noteId:aiId" (aiTasks.ts), so moving changes
 * which form each link needs, on both sides.
 */

export const WHY_PREFIX = "Why:";

const el = (
  name: string,
  attrs: Record<string, unknown> = {},
  kids: (Y.XmlElement | Y.XmlText)[] = [],
) => {
  const e = new Y.XmlElement(name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v as string);
  if (kids.length) e.insert(0, kids);
  return e;
};

/** The taskItems with this aiId in the note (top-level search: the first of each). */
export function itemsById(doc: Y.Doc, ids: string[]): Y.XmlElement[] {
  const want = new Set(ids);
  const found = new Map<string, Y.XmlElement>();
  const walk = (e: Y.XmlElement | Y.XmlFragment) => {
    for (const c of e.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue;
      const id =
        c.nodeName === "taskItem"
          ? (c.getAttribute(AI_ATTRS.id) as unknown)
          : null;
      if (typeof id === "string" && want.has(id) && !found.has(id)) {
        found.set(id, c);
        continue; // one inside it moves with it
      }
      walk(c);
    }
  };
  walk(getContent(doc));
  return ids
    .map((i) => found.get(i))
    .filter((x): x is Y.XmlElement => Boolean(x));
}

/** Every taskItem in (and including) these elements. */
function taskItemsIn(els: (Y.XmlElement | Y.XmlFragment)[]): Y.XmlElement[] {
  const out: Y.XmlElement[] = [];
  const walk = (e: Y.XmlElement | Y.XmlFragment) => {
    if (e instanceof Y.XmlElement && e.nodeName === "taskItem") out.push(e);
    for (const c of e.toArray()) if (c instanceof Y.XmlElement) walk(c);
  };
  els.forEach(walk);
  return out;
}

const idOf = (e: Y.XmlElement) => {
  const id = e.getAttribute(AI_ATTRS.id) as unknown;
  return typeof id === "string" && id ? id : null;
};

/** Rewrite each item's aiAfter with `map` (a ref as stored → as it should be stored). */
function rewriteAfter(items: Y.XmlElement[], map: (ref: string) => string) {
  for (const it of items) {
    const refs = parseAfter(it.getAttribute(AI_ATTRS.after));
    if (!refs.length) continue;
    const next = [...new Set(refs.map(map))];
    if (next.join(" ") !== refs.join(" "))
      it.setAttribute(AI_ATTRS.after, next.join(" "));
  }
}

/**
 * Copies of the items at the end of the target note, under "From [[source]]" (and "Why: …" when given). A batch
 * from the same note with no new reason joins the last one. An empty note gets its title first.
 * Returns the copies, in the target doc.
 */
export function appendMoved(
  target: Y.Doc,
  title: string,
  from: { id: string; title: string },
  items: Y.XmlElement[],
  why = "",
): Y.XmlElement[] {
  const content = getContent(target);
  const copies = items.map((i) => i.clone());
  const kids = content.toArray();
  const last = kids[kids.length - 1];
  const before = kids[kids.length - 2];
  const fromLine = (p: unknown) =>
    p instanceof Y.XmlElement &&
    p.nodeName === "paragraph" &&
    p
      .toArray()
      .some(
        (c) =>
          c instanceof Y.XmlElement &&
          c.nodeName === "noteLink" &&
          c.getAttribute("noteId") === from.id,
      );
  why = why.trim();
  if (
    !why &&
    last instanceof Y.XmlElement &&
    last.nodeName === "taskList" &&
    fromLine(before)
  ) {
    last.push(copies);
    return copies;
  }
  const add: Y.XmlElement[] = [];
  if (
    !kids.length ||
    (kids.length === 1 &&
      kids[0] instanceof Y.XmlElement &&
      !(kids[0] as Y.XmlElement).length)
  ) {
    if (kids.length) content.delete(0, 1);
    add.push(el("heading", { level: 1 }, [new Y.XmlText(title)]));
  }
  add.push(
    el("paragraph", {}, [
      new Y.XmlText("From "),
      el("noteLink", { noteId: from.id, title: from.title || "Untitled" }),
    ]),
  );
  if (why)
    add.push(el("paragraph", {}, [new Y.XmlText(`${WHY_PREFIX} ${why}`)]));
  add.push(el("taskList", {}, copies));
  content.push(add);
  return copies;
}

/** Take the items out of their lists (a list left empty goes too). */
export function removeItems(items: Y.XmlElement[]) {
  for (const item of items) {
    const list = item.parent as Y.XmlElement | null;
    if (!list) continue;
    const i = list.toArray().indexOf(item);
    if (i >= 0) list.delete(i, 1);
    if (!list.length && list.parent) {
      const home = list.parent as Y.XmlElement | Y.XmlFragment;
      const j = home.toArray().indexOf(list);
      if (j >= 0) home.delete(j, 1);
    }
  }
}

/**
 * Move the items (with everything under them) from one note to the end of another, keeping their "comes after"
 * links working both ways. Each doc changes in one transaction with `origin` (for an UndoManager).
 */
export function moveItems(
  src: { doc: Y.Doc; id: string; title: string },
  dst: { doc: Y.Doc; id: string; title: string },
  items: Y.XmlElement[],
  why = "",
  origin: unknown = null,
): number {
  if (!items.length || src.id === dst.id) return 0;
  const movedIds = new Set(
    taskItemsIn(items)
      .map(idOf)
      .filter((x): x is string => Boolean(x)),
  );
  const dstBefore = taskItemsIn([getContent(dst.doc)]);
  let copies: Y.XmlElement[] = [];
  dst.doc.transact(() => {
    copies = appendMoved(
      dst.doc,
      dst.title,
      { id: src.id, title: src.title },
      items,
      why,
    );
    // in the moved ones: what stays behind is now in another note; what's in the target note is now here
    rewriteAfter(taskItemsIn(copies), (r) =>
      r.includes(":")
        ? r.startsWith(`${dst.id}:`)
          ? r.slice(dst.id.length + 1)
          : r
        : movedIds.has(r)
          ? r
          : `${src.id}:${r}`,
    );
    // in the target note's own to-dos: the moved ones are here now
    rewriteAfter(dstBefore, (r) =>
      r.startsWith(`${src.id}:`) && movedIds.has(r.slice(src.id.length + 1))
        ? r.slice(src.id.length + 1)
        : r,
    );
  }, origin);
  src.doc.transact(() => {
    removeItems(items);
    const content = getContent(src.doc);
    if (!content.length) content.insert(0, [el("paragraph")]);
    // in what stays: the moved ones are in the target note now
    rewriteAfter(taskItemsIn([content]), (r) =>
      !r.includes(":") && movedIds.has(r) ? `${dst.id}:${r}` : r,
    );
  }, origin);
  return items.length;
}
