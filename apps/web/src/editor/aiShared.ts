// AI to-dos (aiTask.tsx): what the pills and the menu share – who it's by, what it waits for, its pill's label.
import type { Node as PMNode } from "@tiptap/pm/model";
import { AI_ATTRS, DONE_BY_YOU, YOUR_AI, awaitsGo, parseAfter, savedForLater, takenOn, type AiStatus } from "@nodaro/core";
import { aiQueueStore, isForYou, type QueueWhy } from "../lib/aiQueue";

/** The AI that worked on it (one you marked done yourself has none to name). */
export const by = (a: Record<string, unknown>) =>
  a.aiBy === DONE_BY_YOU ? "AI" : ((a.aiBy as string | null) ?? "AI");

/** What an item waits for, among the to-dos of its own note (one in another note can't be seen from here). */
export interface Waits {
  /** the unfinished ones here, by their text */
  open: string[];
  /** their ids, in the same order */
  openIds: string[];
  /** none of them is handed to AI: it waits for you to mark them done */
  onYou: boolean;
  /** what it comes down to, following the waits down, that only you can settle (one waiting on AI's work has none) */
  held: Held[];
  /** the unfinished ones in other notes, by their text, as the server last said */
  away: string[];
  /** links to to-dos in other notes */
  elsewhere: number;
  /** …as "noteId:aiId" */
  elsewhereRefs: string[];
}
interface Held {
  id: string;
  text: string;
  kind: Exclude<QueueWhy["kind"], "working" | "ready">;
  /** a question you saved for later */
  later?: boolean;
  /** in another note */
  noteId?: string;
}
type Known = Map<string, { done: boolean; text: string; ai: boolean; status: AiStatus | null; after: string[]; later: boolean }>;

/** Every to-do with an id in the note: done (ticked, or done by AI) or not, and its text. */
export function knownItems(doc: PMNode): Known {
  const out: Known = new Map();
  doc.descendants((n) => {
    if (n.type.name === "taskItem" && n.attrs.aiId)
      out.set(n.attrs.aiId as string, {
        done: Boolean(n.attrs.checked) || n.attrs.aiStatus === "done",
        text: n.firstChild?.textContent.trim() ?? "",
        ai: Boolean(n.attrs.aiStatus),
        status: (n.attrs.aiStatus as AiStatus | null) ?? null,
        after: afterOf(n.attrs),
        later: isLater(n.attrs),
      });
    return true;
  });
  return out;
}

/** Over to you, but you saved it for later. */
export const isLater = (a: Record<string, unknown>) => savedForLater(a.aiStatus, a.aiNeeds, a.aiLater);

/** The finished AI to-dos "Put away all" takes, and how many of them are still For you (as finishedAiTasks in core/putAway.ts). */
export function finishedIn(doc: PMNode): { count: number; needs: number } {
  let count = 0;
  let needs = 0;
  doc.descendants((n) => {
    if (n.type.name !== "taskItem" || !n.attrs.aiId) return true;
    if (n.attrs.aiStatus !== "done" && n.attrs.aiStatus !== "dropped") return true;
    let saved = isLater(n.attrs);
    n.descendants((c) => {
      if (c.type.name === "taskItem" && isLater(c.attrs)) saved = true;
      return !saved;
    });
    if (!saved) {
      count++;
      if (n.attrs.aiNeeds) needs++;
    }
    return false; // what's inside it goes (or stays) with it
  });
  return { count, needs };
}

export const afterOf = (a: Record<string, unknown>) => parseAfter(a.aiAfter);

/**
 * The unfinished ones it comes down to that need you: a question, one not with AI, one it dropped, a circle.
 * Followed through this note as it is now; past it (`outside`) only the server can see (its queue, as last fetched).
 */
function heldBy(a: Record<string, unknown>, known: Known): { held: Held[]; outside: boolean } {
  const held: Held[] = [];
  let outside = false;
  const seen = new Set<string>();
  const path: string[] = [];
  const visit = (id: string, after: string[]) => {
    seen.add(id);
    path.push(id);
    for (const r of after) {
      if (r.includes(":")) {
        outside = true;
        continue;
      }
      const k = known.get(r);
      if (!k || k.done) continue;
      const text = k.text || "a to-do";
      if (path.includes(r) && !held.some((h) => h.kind === "loop")) held.push({ id: r, text, kind: "loop" });
      if (seen.has(r)) continue;
      if (k.status === "ready") {
        visit(r, k.after);
        continue;
      }
      seen.add(r);
      if (!k.status) held.push({ id: r, text, kind: "todo" });
      else if (k.status === "question" || k.status === "dropped") held.push({ id: r, text, kind: k.status, ...(k.later ? { later: true } : {}) });
    }
    path.pop();
  };
  visit((a.aiId as string | null) ?? "", afterOf(a));
  return { held, outside };
}

/** A waiting item as the server last said. */
const queuedAs = (a: Record<string, unknown>) =>
  aiQueueStore.get().q?.items.find((t) => t.aiId === a.aiId && t.state === "waiting");

/** What's needed of you, in words: "your answer on “…”". */
export const heldText = (h: Held, n = 40): string => {
  const name = h.text ? `“${clip(h.text, n)}”` : "a to-do in a locked note";
  switch (h.kind) {
    case "question":
      return `your answer on ${name}${h.later ? " (saved for later)" : ""}`;
    case "dropped":
      return `you: AI dropped ${name}`;
    case "loop":
      return `you: it goes in a circle with ${name}`;
    case "unreachable":
      return `you: no AI can open the note of ${name}`;
  }
  return `you: ${name} isn’t with AI`;
};

export function waitsOf(a: Record<string, unknown>, known: Known): Waits {
  const w: Waits = { open: [], openIds: [], onYou: true, held: [], away: [], elsewhere: 0, elsewhereRefs: [] };
  for (const r of afterOf(a)) {
    if (r.includes(":")) w.elsewhere++, w.elsewhereRefs.push(r);
    else {
      const k = known.get(r);
      // one that's gone doesn't hold it up
      if (k && !k.done) {
        w.open.push(k.text || "a to-do");
        w.openIds.push(r);
        if (k.ai) w.onYou = false;
      }
    }
  }
  const { held, outside } = heldBy(a, known);
  w.held = held;
  const t = outside ? queuedAs(a) : undefined;
  if (t) {
    if (w.elsewhere) w.away = t.after.filter((x) => x.noteId !== t.noteId).map((x) => x.text || "a to-do in a locked note");
    if (w.away.length) w.onYou = false;
    // (one in this note is known better from here)
    for (const x of (t.why ?? []).filter(isForYou))
      if (!known.has(x.aiId) || (x.kind === "loop" && !held.some((h) => h.kind === "loop")))
        w.held.push({ id: x.aiId, text: x.text, kind: x.kind as Held["kind"], ...(x.later ? { later: true } : {}), ...(x.noteId !== t.noteId ? { noteId: x.noteId } : {}) });
  }
  // what an AI asked or gave up on is easier to miss than a to-do of your own
  const order = ["question", "dropped", "unreachable", "todo", "loop"];
  // (one you saved for later comes last: the others can be settled now)
  w.held.sort((x, y) => Number(Boolean(x.later)) - Number(Boolean(y.later)) || order.indexOf(x.kind) - order.indexOf(y.kind));
  return w;
}

/**
 * The other way round: for each unfinished to-do, the unfinished to-dos in the note that wait for it (by their
 * text). So the one holding others up says so – "2 to-dos wait for this" – instead of only the waiting one.
 */
export function waitedOn(
  doc: PMNode,
  known: Known,
): Map<string, { id: string; text: string }[]> {
  const out = new Map<string, { id: string; text: string }[]>();
  doc.descendants((n) => {
    if (n.type.name !== "taskItem" || !n.attrs.aiAfter || n.attrs.checked)
      return true;
    if (n.attrs.aiStatus === "done" || n.attrs.aiStatus === "dropped")
      return true;
    const text = n.firstChild?.textContent.trim() || "a to-do";
    for (const r of afterOf(n.attrs)) {
      const k = r.includes(":") ? null : known.get(r);
      if (!k || k.done) continue;
      if (!out.has(r)) out.set(r, []);
      out.get(r)!.push({ id: (n.attrs.aiId as string | null) ?? "", text });
    }
    return true;
  });
  return out;
}

const NO_WAITS: Waits = { open: [], openIds: [], onYou: true, held: [], away: [], elsewhere: 0, elsewhereRefs: [] };

export const label = (
  a: Record<string, unknown>,
  now = Date.now(),
  waits: Waits = NO_WAITS,
): { text: string; cls: string; title: string } => {
  const l = baseLabel(a, now);
  const pri =
    a.aiPri === "force" || a.aiPri === "high" || a.aiPri === "low"
      ? (a.aiPri as string)
      : "";
  const names = [...waits.open, ...waits.away];
  if (l.cls === "ready" && names.length) {
    const n = names.length;
    // say plainly what has to happen, and who does it: you finishing it, or an AI finishing it
    const what = n === 1 ? `“${clip(names[0], 22)}”` : `${n} to-dos`;
    return {
      text: `⏳ ${waits.onYou ? `Waits for you to finish ${what}` : waits.held.length ? `Waits for ${heldText(waits.held[0], 22)}` : `Waits for ${what}`}${pri ? ` · ${pri}` : ""}`,
      cls: "waiting",
      title: `Not started yet: it comes after ${names.map((t) => `“${clip(t, 60)}”`).join(", ")}. No agent picks it up until ${n === 1 ? "that is" : "those are"} marked done (by you or an AI).${waits.held.length && !waits.onYou ? ` It’s waiting for ${waits.held.map((h) => heldText(h, 60)).join("; ")}.` : ""} Tap for where ${n === 1 ? "it is" : "they are"}, or to start it without waiting.`,
    };
  }
  const elsewhere = waits.elsewhere
    ? ` (and only once the ${waits.elsewhere === 1 ? "to-do" : `${waits.elsewhere} to-dos`} in another note it comes after ${waits.elsewhere === 1 ? "is" : "are"} finished)`
    : "";
  return {
    ...l,
    text:
      pri && (l.cls === "ready" || l.cls === "working")
        ? `${l.text} · ${pri}`
        : l.text,
    title: `${l.title}${l.cls === "ready" ? elsewhere : ""}${pri ? ` · ${pri} priority` : ""}`,
  };
};

const baseLabel = (
  a: Record<string, unknown>,
  now = Date.now(),
): { text: string; cls: string; title: string } => {
  const status = a.aiStatus as AiStatus;
  const by = (a.aiBy as string | null) ?? "AI";
  const stale =
    status === "working" && typeof a.aiLease === "number" && a.aiLease < now;
  switch (status) {
    case "ready":
      if (a.aiAsk)
        return {
          text: "Question for AI",
          cls: "ready",
          title:
            "Waiting for an AI to answer your question – it answers under it, and the to-do comes back to you to decide",
        };
      return a.aiFor === YOUR_AI
        ? {
            text: "Ready for your AI",
            cls: "ready",
            title:
              (a.aiNote as string | null) ||
              "Your AI on your server answers it in the note in a moment: one reply, no tools or commands",
          }
        : {
            text: "Ready for AI",
            cls: "ready",
            title:
              "Waiting for an agent to pick it up: an Automation (on Claude, Codex or your own model) or an AI app",
          };
    case "working":
      return stale
        ? {
            text: "Ready for AI",
            cls: "ready",
            title: `${by} stopped working on it – it can be picked up again`,
          }
        : a.aiAsk
          ? {
              text: `${by} answering`,
              cls: "working",
              title:
                (a.aiNote as string | null) ??
                `${by} is answering your question`,
            }
          : {
              text: `${by} working`,
              cls: "working",
              title: (a.aiNote as string | null) ?? `${by} is working on it`,
            };
    case "done":
      if (isLater(a)) return laterLabel(a, `For you: ${a.aiNeeds as string}`);
      // finished, and something's over to you (👉 For you): it stands out until you mark it handled
      return a.aiNeeds
        ? {
            text: `For you · ${by}`,
            cls: "needs",
            title: `Done by ${by} – for you: ${a.aiNeeds as string}`,
          }
        : { text: `Done · ${by}`, cls: "done", title: `Done by ${by}` };
    case "dropped":
      return {
        text: `Dropped · ${by}`,
        cls: "dropped",
        title: `${by} dropped it – the reason is under it`,
      };
    case "question":
      if (isLater(a)) return laterLabel(a, `${by} has a question`);
      return {
        text: `${by} asks – answer`,
        cls: "question",
        title: `${by} has a question – tap to answer`,
      };
  }
  return { text: "AI", cls: "", title: "" };
};

/** Its pill while it's saved for later: calm, with your reason. */
const laterLabel = (a: Record<string, unknown>, what: string) => {
  const why = (a.aiLaterWhy as string | null) || "";
  return { text: "Saved for later", cls: "later", title: `Saved for later${why ? ` (${why})` : ""}. ${what}` };
};

/** The status in a word or two, for the card's header (what it means in full is the label's title, a tap away). */
export function shortLabel(
  a: Record<string, unknown>,
  cls: string,
  waits: Waits = NO_WAITS,
): string {
  switch (cls) {
    case "waiting":
      // it's you it waits for, directly or down the line
      if (!waits.onYou && waits.held.length) {
        const [h] = waits.held;
        return `${h.kind === "question" ? "Answer first" : h.kind === "dropped" ? "AI dropped" : "Needs you"}: ${h.text ? `“${clip(h.text, 40)}”` : "a to-do in a locked note"}`;
      }
      const names = [...waits.open, ...waits.away];
      return `${waits.onYou ? "Finish first" : "After"}: ${names.length === 1 ? `“${clip(names[0], 40)}”` : `${names.length} to-dos`}`;
    case "ready":
      return a.aiAsk ? "Question" : a.aiFor === YOUR_AI ? "Your AI" : "Ready";
    case "working":
      return a.aiAsk ? "Answering" : "Working";
    case "question":
      return "Asks you";
    case "needs":
      return "For you";
    case "later":
      return `For later${a.aiLaterWhy ? `: ${clip(a.aiLaterWhy as string, 40)}` : ""}`;
    case "done":
      return "Done";
    case "dropped":
      return "Dropped";
  }
  return "AI";
}

/** In an AI Task List, a to-do not handed over yet: a card too, with Ready for AI in its header. */
export const isDraft = (node: PMNode, list: PMNode | null | undefined) =>
  list?.type.name === "taskList" &&
  list.attrs.kind === "ai" &&
  !node.attrs.aiStatus &&
  !node.attrs.checked &&
  !takenOn(node.attrs, node.firstChild?.textContent ?? "", false);

/** Is what's at `pos` inside an AI's to-do (so part of its work)? */
export const inAiItem = (doc: PMNode, pos: number) => {
  const at = doc.resolve(pos);
  for (let d = at.depth; d > 0; d--) if (at.node(d).type.name === "taskItem" && at.node(d).attrs.aiStatus) return true;
  return false;
};

/** Does the item at `pos` wait for your go-ahead before an AI does it? */
export const isGo = (doc: PMNode, node: PMNode, pos: number) =>
  Boolean(!node.attrs.aiStatus && node.attrs.aiId && node.firstChild?.isTextblock) &&
  awaitsGo(node.attrs, node.firstChild!.textContent, inAiItem(doc, pos));

/** Does this item show as an AI card, with its buttons in its header (aiHead.ts)? One that waits for your go-ahead does too (isGo). */
export const isCard = (node: PMNode, list: PMNode | null | undefined) =>
  Boolean(node.attrs.aiStatus && node.attrs.aiId && node.firstChild?.isTextblock) ||
  isDraft(node, list);

export const ATTR_NAMES = Object.values(AI_ATTRS);

export const clip = (t: string, n: number) =>
  t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;

/** The pictures and videos in what was pasted, dropped or picked. */
export const mediaIn = (
  list: FileList | File[] | DataTransferItemList | null | undefined,
): File[] => {
  if (!list) return [];
  const out: File[] = [];
  for (const x of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = x instanceof File ? x : x.kind === "file" ? x.getAsFile() : null;
    if (f && /^(image|video)\//.test(f.type))
      out.push(
        f.name
          ? f
          : new File([f], `${f.type.startsWith("video/") ? "video" : "picture"}.${f.type.split("/")[1] || "png"}`, {
              type: f.type,
            }),
      );
  }
  return out;
};
