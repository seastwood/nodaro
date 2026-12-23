// AI to-dos (aiTask.tsx): what the pills and the menu share – who it's by, what it waits for, its pill's label.
import type { Node as PMNode } from "@tiptap/pm/model";
import { AI_ATTRS, YOUR_AI, parseAfter, type AiStatus } from "@nodaro/core";

export const by = (a: Record<string, unknown>) =>
  (a.aiBy as string | null) ?? "AI";

/** What an item waits for, among the to-dos of its own note (one in another note can't be seen from here). */
export interface Waits {
  /** the unfinished ones here, by their text */
  open: string[];
  /** their ids, in the same order */
  openIds: string[];
  /** none of them is handed to AI: it waits for you to tick them */
  onYou: boolean;
  /** links to to-dos in other notes */
  elsewhere: number;
  /** …as "noteId:aiId" */
  elsewhereRefs: string[];
}
type Known = Map<string, { done: boolean; text: string; ai: boolean }>;

/** Every to-do with an id in the note: done (ticked, or done by AI) or not, and its text. */
export function knownItems(doc: PMNode): Known {
  const out: Known = new Map();
  doc.descendants((n) => {
    if (n.type.name === "taskItem" && n.attrs.aiId)
      out.set(n.attrs.aiId as string, {
        done: Boolean(n.attrs.checked) || n.attrs.aiStatus === "done",
        text: n.firstChild?.textContent.trim() ?? "",
        ai: Boolean(n.attrs.aiStatus),
      });
    return true;
  });
  return out;
}

export const afterOf = (a: Record<string, unknown>) => parseAfter(a.aiAfter);

export function waitsOf(a: Record<string, unknown>, known: Known): Waits {
  const w: Waits = { open: [], openIds: [], onYou: true, elsewhere: 0, elsewhereRefs: [] };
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

const NO_WAITS: Waits = { open: [], openIds: [], onYou: true, elsewhere: 0, elsewhereRefs: [] };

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
  if (l.cls === "ready" && waits.open.length) {
    const n = waits.open.length;
    // say plainly what has to happen, and who does it: you ticking it, or an AI finishing it
    const what = n === 1 ? `“${clip(waits.open[0], 22)}”` : `${n} to-dos`;
    return {
      text: `⏳ ${waits.onYou ? `Waits for you to tick ${what}` : `Waits for ${what}`}${pri ? ` · ${pri}` : ""}`,
      cls: "waiting",
      title: `Not started yet: it comes after ${waits.open.map((t) => `“${clip(t, 60)}”`).join(", ")}. No agent picks it up until ${n === 1 ? "that is" : "those are"} ticked (or done by AI). Tap for where ${n === 1 ? "it is" : "they are"}, or to start it without waiting.`,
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
              "Waiting for an agent to pick it up: an Automation (on Claude or your own Ollama model) or an AI app",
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
      return {
        text: `${by} asks – answer`,
        cls: "question",
        title: `${by} has a question – tap to answer`,
      };
  }
  return { text: "AI", cls: "", title: "" };
};

/** The status in a word or two, for the card's header (what it means in full is the label's title, a tap away). */
export function shortLabel(
  a: Record<string, unknown>,
  cls: string,
  waits: Waits = NO_WAITS,
): string {
  switch (cls) {
    case "waiting":
      return `${waits.onYou ? "Tick first" : "After"}: ${waits.open.length === 1 ? `“${clip(waits.open[0], 40)}”` : `${waits.open.length} to-dos`}`;
    case "ready":
      return a.aiAsk ? "Question" : a.aiFor === YOUR_AI ? "Your AI" : "Ready";
    case "working":
      return a.aiAsk ? "Answering" : "Working";
    case "question":
      return "Asks you";
    case "needs":
      return "For you";
    case "done":
      return "Done";
    case "dropped":
      return "Dropped";
  }
  return "AI";
}

/** In a For AI list, a to-do not handed over yet: a card too, with Ready for AI in its header. */
export const isDraft = (node: PMNode, list: PMNode | null | undefined) =>
  list?.type.name === "taskList" &&
  list.attrs.kind === "ai" &&
  !node.attrs.aiStatus &&
  !node.attrs.checked;

/** Does this item show as an AI card, with its buttons in its header (aiHead.ts)? */
export const isCard = (node: PMNode, list: PMNode | null | undefined) =>
  Boolean(node.attrs.aiStatus && node.attrs.aiId && node.firstChild?.isTextblock) ||
  isDraft(node, list);

export const ATTR_NAMES = Object.values(AI_ATTRS);

export const clip = (t: string, n: number) =>
  t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;

export const imagesIn = (
  list: FileList | DataTransferItemList | null | undefined,
): File[] => {
  if (!list) return [];
  const out: File[] = [];
  for (const x of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = x instanceof File ? x : x.kind === "file" ? x.getAsFile() : null;
    if (f && f.type.startsWith("image/"))
      out.push(
        f.name
          ? f
          : new File([f], `picture.${f.type.split("/")[1] || "png"}`, {
              type: f.type,
            }),
      );
  }
  return out;
};
