// AI to-dos (aiTask.tsx): the header of a card – how it's going, its priority, its number in the queue, and its ⋯.
import { Decoration, type EditorView } from "@tiptap/pm/view";
import { jobsStore, type RunningAutomation } from "../lib/jobs";
import { aiQueueStore, queuePlace } from "../lib/aiQueue";
import { priorityName, prioritySvg, type PriorityLevel } from "../lib/priority";

/**
 * The header is one slim row beside the checkbox, and the item's text starts under it at the card's full width:
 *
 *   ☐  ● Working · Bash   ⬆   #3                ⋯
 *
 * Its buttons only say what was tapped (events on the editor's DOM): AiPillMenu.tsx opens the status and priority
 * menus, ItemCopyButton.tsx the ⋯ menu, dragging by it, and Ready for AI. What changes outside the note (the
 * number, a run's live step) is written into the header in place: drawing the card again could disturb the cursor.
 */
export interface HeadInfo {
  aiId: string;
  cls: string;
  text: string;
  title: string;
  /** null: none shown (it's finished) */
  priority: PriorityLevel | null;
}

/** What ⋯ and Ready for AI in a header tell ItemCopyButton: the item (the position just inside it) and the button. */
export interface HeadTap {
  item: number;
  button: HTMLElement;
  /** ⋯ pressed: it may become a drag */
  press?: PointerEvent;
}

const icon = (d: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON_MORE = icon(
  '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
);
const ICON_BOT = icon(
  '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
);

type Head = HTMLElement & { stopFollowing?: () => void };

/** The header at the start of an item (`at`: just inside it); `h` null: not handed to AI yet. */
export function cardHead(at: number, h: HeadInfo | null): Decoration {
  return Decoration.widget(
    at,
    (view, getPos) => (h ? head(h, view, getPos) : draftHead(view, getPos)),
    {
      side: -1,
      ignoreSelection: true,
      stopEvent: () => true,
      key: h
        ? `ai-head:${h.aiId}:${h.cls}:${h.text}:${h.title}:${h.priority}`
        : "ai-head:draft",
      destroy: (n) => (n as Head).stopFollowing?.(),
    },
  );
}

function button(cls: string, onTap: (b: HTMLButtonElement) => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  // the note keeps its cursor (and the keyboard)
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onTap(b);
  });
  return b;
}

function row(): Head {
  const el = document.createElement("div");
  el.className = "ai-head";
  el.contentEditable = "false";
  return el;
}

const tell = (b: HTMLElement, type: string, detail: unknown) =>
  b.dispatchEvent(new CustomEvent(type, { bubbles: true, detail }));

/** ⋯: the item's menu; pressed and moved, it picks the to-do up. */
function more(getPos: () => number | undefined) {
  const at = (type: string, b: HTMLElement, press?: PointerEvent) => {
    const item = getPos();
    if (item !== undefined)
      tell(b, type, { item, button: b, press } satisfies HeadTap);
  };
  const b = button("ai-head-more", () => at("ai-item-menu", b));
  b.innerHTML = ICON_MORE;
  b.title = "Copy, move, delete… – or drag the to-do onto a note in the list";
  b.setAttribute("aria-label", "Item menu: copy, move, delete…");
  b.setAttribute("aria-haspopup", "menu");
  b.addEventListener("pointerdown", (e) => at("ai-item-press", b, e));
  return b;
}

function draftHead(_view: EditorView, getPos: () => number | undefined): Head {
  const el = row();
  const ready = button("ai-head-ready", (b) => {
    const item = getPos();
    if (item !== undefined)
      tell(b, "ai-item-ready", { item, button: b } satisfies HeadTap);
  });
  ready.innerHTML = `${ICON_BOT}<span>Ready for AI</span>`;
  ready.title = "Hand this to-do to an AI app";
  el.append(ready, more(getPos));
  return el;
}

function head(h: HeadInfo, _view: EditorView, getPos: () => number | undefined): Head {
  const el = row();
  const status = button(`ai-status ${h.cls}`, (b) =>
    tell(b, "ai-pill", { aiId: h.aiId }),
  );
  status.dataset.aiId = h.aiId;
  status.setAttribute("aria-haspopup", "menu");
  const dot = document.createElement("span");
  dot.className = "ai-dot";
  const word = document.createElement("span");
  word.className = "ai-status-text";
  status.append(dot, word);
  el.append(status);
  if (h.priority) {
    const pri = button("ai-head-pri", (b) =>
      tell(b, "ai-pill", { aiId: h.aiId, order: true }),
    );
    pri.innerHTML = prioritySvg(h.priority);
    pri.title = `${priorityName(h.priority)} priority – tap to change it`;
    pri.setAttribute("aria-label", pri.title);
    pri.setAttribute("aria-haspopup", "menu");
    el.append(pri);
  }
  const place = document.createElement("span");
  place.className = "ai-place";
  el.append(place, more(getPos));

  const live = h.cls === "working" || h.cls === "ready";
  const find = (): RunningAutomation | undefined =>
    live
      ? jobsStore
          .get()
          .automations?.find((r) =>
            r.refs?.some((x) => x.endsWith(`:${h.aiId}`)),
          )
      : undefined;
  const draw = () => {
    // an automation runs for it (it may not have claimed it yet: loading its model, say): which AI, and where it is
    const r = find();
    status.classList.toggle("live", Boolean(r));
    const step = r?.step ? shortStep(r.step) : "working";
    word.textContent = r
      ? `${r.agent ?? "AI"} · ${step}${r.stepAt && Date.now() - r.stepAt > 5000 ? ` · ${ago(r.stepAt)}` : ""}`
      : h.text;
    status.title = r
      ? `${r.agent ?? "AI"} (automation “${r.name}”, running ${ago(r.since)}): ${r.step ?? "working"}${r.detail ? ` – ${r.detail}` : ""}${r.stepAt ? `, for ${ago(r.stepAt)}` : ""}. Tap › Watch it work to see its terminal.`
      : h.title;
    const n = !r && (h.cls === "ready" || h.cls === "waiting") ? queuePlace(h.aiId) : null;
    place.hidden = n === null;
    place.textContent = n === null ? "" : `#${n}`;
    place.title = n === null ? "" : n === 1 ? "Next in the queue" : `Number ${n} in the queue`;
  };
  draw();
  const offs = [jobsStore.subscribe(draw), aiQueueStore.subscribe(draw)];
  const timer = live
    ? setInterval(() => el.isConnected && find() && draw(), 1000)
    : undefined;
  el.stopFollowing = () => {
    offs.forEach((off) => off());
    clearInterval(timer);
  };
  return el;
}

/** "Loading qwen3:8b into memory" → "loading the model": short enough for the pill */
function shortStep(step: string): string {
  if (/^Getting .* ready/.test(step)) return "getting ready";
  if (/^Loading .* into memory/.test(step)) return "loading the model";
  if (step.startsWith("Waiting for"))
    return step.includes("first word")
      ? "reading its instructions"
      : "thinking";
  if (step.startsWith("Running "))
    return step.slice(8).replace(/^nodaro: /, "");
  if (step === "Choosing what to run") return "choosing a tool";
  if (step === "Getting the latest from git") return "git pull";
  if (step === "Starting Claude Code" || step === "Starting") return "starting";
  return step.toLowerCase();
}
const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60
    ? `${s}s`
    : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};
