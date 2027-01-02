// AI to-dos (aiTask.tsx): their cards – the header (aiHead.ts), and the box to write to the AI under them.
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { MESSAGE_PREFIX, askable, isDecision, isGoAhead } from "@nodaro/core";
import { aiQueueStore } from "../lib/aiQueue";
import { relatedStore, relatedText, type Related } from "../lib/related";
import { levelOf } from "../lib/priority";
import { cardFoot, cardHead, goHead, type HeadInfo, type QuickTap } from "./aiHead";
import { inlineEdit } from "./inlineEdit";
import { isLongItem } from "./itemFold";
import { fitsUpload } from "../lib/attachments";
import { onTap } from "./noteButton";
import {
  by,
  clip,
  mediaIn,
  knownItems,
  waitsOf,
  waitedOn,
  label,
  shortLabel,
  isDraft,
  isGo,
  inAiItem,
} from "./aiShared";
import { hasPicks, onPicked, questionsOf, type Question } from "./aiQuestions";

const pillKey = new PluginKey<DecorationSet>("aiPills");

/** "🔗 “Tier 2…” waits for this – mark it done when it's finished": on a to-do others wait for. A tap goes to the (first) one waiting. */
function waitedMark(
  at: number,
  a: Record<string, unknown>,
  waiters: { id: string; text: string }[],
): Decoration {
  const n = waiters.length;
  const ai = Boolean(a.aiStatus);
  const text = `🔗 ${n === 1 ? `“${clip(waiters[0].text, 24)}” waits for this` : `${n} to-dos wait for this`}${ai ? "" : " – mark it done when it’s finished"}`;
  const title = `${waiters.map((w) => `“${clip(w.text, 60)}”`).join(", ")} ${n === 1 ? "comes" : "come"} after this one: no agent starts ${n === 1 ? "it" : "them"} until this is ${ai ? "done" : "marked done"}. Tap to go there.`;
  return Decoration.widget(
    at,
    () => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ai-waited";
      b.contentEditable = "false";
      b.textContent = text;
      b.title = title;
      onTap(b, () =>
        b.dispatchEvent(
          new CustomEvent("ai-goto", {
            bubbles: true,
            detail: { aiId: waiters[0].id },
          }),
        ),
      );
      return b;
    },
    { side: 1, ignoreSelection: true, key: `ai-waited:${a.aiId}:${text}` },
  );
}

/** "3 to-dos made from this · 1 done": on a to-do that others came from, or that came from one. A tap shows them as a tree. */
function relatedMark(at: number, aiId: string, r: Related): Decoration {
  const text = relatedText(r);
  return Decoration.widget(
    at,
    () => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ai-waited ai-related";
      b.contentEditable = "false";
      b.innerHTML = ICON_TREE;
      b.append(text);
      b.title = "See what it was made from and what was made from it, as a tree";
      onTap(b, () =>
        b.dispatchEvent(
          new CustomEvent("ai-related", { bubbles: true, detail: { aiId } }),
        ),
      );
      return b;
    },
    { side: 2, ignoreSelection: true, key: `ai-related:${aiId}:${text}` },
  );
}

export function pills(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  const known = knownItems(doc);
  const waited = waitedOn(doc, known);
  const { by: kin } = relatedStore.get();
  doc.descendants((node, pos, parent) => {
    if (node.type.name !== "taskItem") return true;
    const a = node.attrs as Record<string, unknown>;
    const first = node.firstChild;
    // to-dos wait for this one: say so on it, so it's plain that finishing it is what lets them start
    const waiters = a.aiId ? waited.get(a.aiId as string) : undefined;
    if (waiters?.length && first?.isTextblock)
      decos.push(waitedMark(pos + 1 + first.nodeSize - 1, a, waiters));
    if (a.aiId && first?.isTextblock && kin[a.aiId as string])
      decos.push(relatedMark(pos + 1 + first.nodeSize - 1, a.aiId as string, kin[a.aiId as string]));
    const go = isGo(doc, node, pos);
    if (a.aiStatus && a.aiId && first?.isTextblock) {
      const l = label(a, Date.now(), waitsOf(a, known));
      // an AI to-do has a look of its own: a card, tinted by how it's going (a plain to-do stays a checkbox line)
      decos.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: `ai-card ai-card-${l.cls || "ready"}`,
        }),
      );
      const waits = waitsOf(a, known);
      const info: HeadInfo = {
        aiId: a.aiId as string,
        cls: l.cls,
        text: shortLabel(a, l.cls, waits),
        title: l.title,
        priority:
          a.aiStatus === "done" || a.aiStatus === "dropped"
            ? null
            : levelOf(a.aiPri),
      };
      decos.push(cardHead(pos + 1, info));
      // long: its header is off the screen by the time you've read it
      if (isLongItem(node)) decos.push(cardFoot(pos + node.nodeSize - 1, info));
      // your messages to it: has it read each one yet? (aiSeen counts those it has been shown: in its brief
      // when it claimed it, or at update_task / complete_task since)
      const seen = Number(a.aiSeen ?? 0) || 0;
      let nth = 0;
      node.forEach((c, off) => {
        if (
          c.type.name !== "paragraph" ||
          !c.textContent.trim().startsWith(MESSAGE_PREFIX)
        )
          return;
        const i = nth++;
        const read = i < seen && a.aiStatus !== "ready";
        const text = read
          ? "✓ Seen"
          : a.aiStatus === "working"
            ? "Not read yet"
            : a.aiStatus === "ready"
              ? "Read when an AI picks it up"
              : "Not read";
        const title = read
          ? `${by(a)} has been shown this message`
          : a.aiStatus === "working"
            ? `${by(a)} is shown it at its next step (when it reports progress, or before it can finish)`
            : "";
        decos.push(
          Decoration.widget(
            pos + 1 + off + 1,
            () => {
              const sp = document.createElement("span");
              sp.className = `ai-seen${read ? " read" : ""}`;
              sp.contentEditable = "false";
              sp.textContent = text;
              if (title) sp.title = title;
              return sp;
            },
            {
              side: -1,
              ignoreSelection: true,
              key: `ai-seen:${a.aiId}:${i}:${text}`,
            },
          ),
        );
      });
      // a box to write to it, built into the bottom of the item: answer its question, tell it more while it
      // works, or follow up on what it did
      const mode = chatMode(a, l.cls);
      const waiting = a.aiStatus === "ready" || l.cls === "ready";
      const asked = mode === "answer" ? questionsOf(node) : [];
      if (mode)
        decos.push(
          Decoration.widget(
            pos + node.nodeSize - 1,
            () => chatBox(a.aiId as string, mode, by(a), waiting, asked),
            {
              side: -1,
              ignoreSelection: true,
              stopEvent: () => true,
              key: `ai-chat:${a.aiId}:${mode}:${by(a)}:${waiting ? "w" : ""}${asked.map((q) => `${q.key}:${q.text}`).join("|")}`,
            },
          ),
        );
    } else if (go) {
      // an AI filed it, or it's a decision: a card too, in the colour of what waits on you
      decos.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: "ai-card ai-card-go",
        }),
        goHead(pos + 1),
      );
    } else if (isDraft(node, parent)) {
      // in an AI Task List, a to-do not handed over yet: an empty card waiting for its Ready for AI
      decos.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: "ai-card ai-card-draft",
        }),
        cardHead(pos + 1, null),
      );
    }
    if (
      !a.aiStatus &&
      first?.isTextblock &&
      askable(a, first.textContent.trim()) &&
      // (a step inside an AI's to-do is part of its work, unless it's a decision for you)
      (!inAiItem(doc, pos) || isDecision(first.textContent))
    ) {
      // a decision an AI filed for you: ask about it before deciding
      decos.push(
        Decoration.widget(
          pos + node.nodeSize - 1,
          () => chatBox(a.aiId as string, "ask", "AI", false, [], go),
          {
            side: -1,
            ignoreSelection: true,
            stopEvent: () => true,
            key: `ai-chat:${a.aiId}:ask${go ? ":go" : ""}`,
          },
        ),
      );
    }
    return true;
  });
  return DecorationSet.create(doc, decos);
}

export type ChatMode = "answer" | "message" | "reply" | "ask";

/** What the box under an AI's to-do does: answer its question, tell it more while it works, or follow up. */
function chatMode(a: Record<string, unknown>, _cls: string): ChatMode | null {
  if (a.aiStatus === "question") return "answer";
  if (a.aiStatus === "done" || a.aiStatus === "dropped") return "reply";
  // Ready (it's in the brief when an AI claims it) or in progress (shown at its next step): add to what it's told
  if (a.aiStatus) return "message";
  return null;
}

/** What's typed in a to-do's box, kept while the box is drawn again (the AI changed the item meanwhile). */
const drafts = new Map<string, string>();
/** The to-do whose box has the cursor (it gets it back when drawn again); a finished one's box, opened. */
let chatFocus: string | null = null;
const chatOpened = new Set<string>();
/** Pictures pasted or picked into a to-do's box, waiting to go with what's typed. */
const draftPics = new Map<string, File[]>();
/** The boxes drawn for each to-do: told to show its draft again when it changes outside them (the dialog). */
const liveBoxes = new Map<string, Map<HTMLElement, () => void>>();

/** What's waiting in a to-do's box: its text and pictures. */
export const draftOf = (aiId: string) => ({
  text: drafts.get(aiId) ?? "",
  files: draftPics.get(aiId) ?? [],
});

/** Put text and pictures (back) in a to-do's box – the dialog closed without sending, or sending failed. Empty: clears it. */
export function keepDraft(aiId: string, text: string, files: File[]) {
  if (text) drafts.set(aiId, text);
  else drafts.delete(aiId);
  if (files.length) draftPics.set(aiId, files);
  else draftPics.delete(aiId);
  if (text || files.length) chatOpened.add(aiId);
  const boxes = liveBoxes.get(aiId);
  if (!boxes) return;
  for (const [row, show] of boxes)
    if (row.isConnected) show();
    else boxes.delete(row);
  if (!boxes.size) liveBoxes.delete(aiId);
}

// an answer tapped above the box: it can be sent now
onPicked((aiId) => liveBoxes.get(aiId)?.forEach((show) => show()));

export interface ChatSend {
  aiId: string;
  mode: ChatMode;
  text: string;
  /** pictures pasted or picked: they go with the text */
  files?: File[];
  /** open the dialog instead of sending */
  dialog?: boolean;
  /** ask mode: hand it to AI to do (the text goes with it as instructions), not only a question about it */
  go?: boolean;
}

export const coarse = () =>
  typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/**
 * The box at the bottom of an AI's to-do: one line that grows as you write, a picture button and a send button.
 * A finished to-do shows only a small "Follow up" button until it's tapped, so done lists stay calm.
 */
function chatBox(
  aiId: string,
  mode: ChatMode,
  who: string,
  waiting = false,
  /** its questions with answers to tap */
  asked: Question[] = [],
  /** it waits for your go-ahead: you can also take it on yourself */
  canTake = false,
): HTMLElement {
  const one = asked.length > 0 && asked[0].n === null;
  const row = document.createElement("div");
  row.className = `ai-chat ${mode}`;
  row.contentEditable = "false";
  row.dataset.aiId = aiId;
  const send = (detail: Omit<ChatSend, "aiId" | "mode">) =>
    row.dispatchEvent(
      new CustomEvent("ai-chat", {
        bubbles: true,
        detail: { aiId, mode, ...detail },
      }),
    );

  const box = document.createElement("div");
  box.className = "ai-chat-box";
  const input = document.createElement("textarea");
  input.rows = 1;
  input.enterKeyHint = "send";
  input.placeholder =
    mode === "answer"
      ? one
        ? "Or write your own answer…"
        : asked.length
          ? "Anything to add…"
          : `Answer ${who}…`
      : mode === "message"
        ? waiting
          ? "Add a message – the AI reads it when it picks this up…"
          : `Message ${who} while it works…`
        : mode === "ask"
          ? "Ask about it, or write what to do and tap Do it…"
          : `Follow up with ${who}…`;
  input.setAttribute("aria-label", input.placeholder.replace("…", ""));
  input.value = drafts.get(aiId) ?? "";
  const pic = document.createElement("button");
  pic.type = "button";
  pic.className = "ai-chat-pic";
  pic.title = "Add a picture, screenshot or video";
  pic.setAttribute("aria-label", pic.title);
  pic.innerHTML = ICON_IMAGE;
  const go = document.createElement("button");
  go.type = "button";
  go.className = "ai-chat-send";
  go.title =
    mode === "answer"
      ? "Send your answer"
      : mode === "message"
        ? waiting
          ? "Send – the AI that picks it up reads it first"
          : `Send – ${who} reads it before it finishes`
        : mode === "ask"
          ? "Ask – an AI answers under it, and it stays yours to decide"
          : "Send – it becomes a new to-do under this one, Ready for AI";
  go.setAttribute("aria-label", go.title);
  go.innerHTML = ICON_SEND;
  // asking about a decision: or just hand it to AI to do, with what's written as instructions
  const doIt = mode === "ask" ? document.createElement("button") : null;
  if (doIt) {
    doIt.type = "button";
    doIt.className = "ai-chat-do";
    doIt.textContent = "Do it";
    doIt.title =
      "Hand it to AI to do – Ready for AI, with what you wrote as instructions";
    onTap(doIt, () => submit(true));
  }
  // pictures waiting to go: small previews above the line, each with an ×
  const thumbs = document.createElement("div");
  thumbs.className = "ai-chat-pics";
  let urls: string[] = [];
  const showPics = () => {
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls = [];
    thumbs.replaceChildren();
    const files = draftPics.get(aiId) ?? [];
    thumbs.hidden = !files.length;
    files.forEach((f, i) => {
      const url = URL.createObjectURL(f);
      urls.push(url);
      const s = document.createElement("span");
      const video = f.type.startsWith("video/");
      const img = document.createElement(video ? "video" : "img");
      img.src = video ? `${url}#t=0.1` : url;
      if (img instanceof HTMLImageElement) img.alt = f.name;
      else {
        img.muted = img.playsInline = true;
        img.preload = "metadata";
        img.setAttribute("aria-label", f.name);
      }
      const x = document.createElement("button");
      x.type = "button";
      x.title = video ? "Remove this video" : "Remove this picture";
      x.setAttribute("aria-label", x.title);
      x.textContent = "×";
      onTap(x, () => {
        const left = (draftPics.get(aiId) ?? []).filter((_, j) => j !== i);
        if (left.length) draftPics.set(aiId, left);
        else draftPics.delete(aiId);
        showPics();
        sync();
      });
      s.append(img, x);
      thumbs.append(s);
    });
  };
  const addPics = (picked: File[]) => {
    const files = fitsUpload(picked);
    if (!files.length) return;
    draftPics.set(aiId, [...(draftPics.get(aiId) ?? []), ...files]);
    chatOpened.add(aiId);
    row.classList.add("opened");
    showPics();
    sync();
    input.focus({ preventScroll: true });
  };
  const sync = () => {
    drafts.set(aiId, input.value);
    if (!input.value) drafts.delete(aiId);
    go.disabled =
      !input.value.trim() &&
      !draftPics.get(aiId)?.length &&
      !hasPicks(aiId, asked);
    // asking: say so when what's written reads as a go-ahead, so Enter doing it is no surprise
    if (doIt) doIt.classList.toggle("suggested", isGoAhead(input.value));
    // one line that grows with what's written (up to a few lines, then it scrolls). Not while the box is hidden
    // (a finished to-do's, until Follow up is tapped): it measures 0 there, and a 0px box cut its text off
    input.style.height = "auto";
    if (!input.getClientRects().length) return;
    const h = input.scrollHeight;
    if (h > 0) input.style.height = `${Math.min(h, 160)}px`;
  };
  const submit = (go?: boolean) => {
    const text = input.value.trim();
    const files = draftPics.get(aiId) ?? [];
    if (!text && !files.length && !go && !hasPicks(aiId, asked)) return;
    drafts.delete(aiId);
    draftPics.delete(aiId);
    chatOpened.delete(aiId);
    input.value = "";
    showPics();
    sync();
    input.blur();
    // asking: what reads as a go-ahead ("Yeah do it") hands it to AI to do, instead of being sent as a question
    send({
      text,
      ...(files.length ? { files } : {}),
      ...(mode === "ask" ? { go: go ?? isGoAhead(text) } : {}),
    });
  };
  input.addEventListener("input", sync);
  input.addEventListener("focus", () => ((chatFocus = aiId), sync()));
  input.addEventListener("blur", () => {
    if (chatFocus === aiId) chatFocus = null;
    // an ask box left empty folds back to its button
    const empty = () => !input.value.trim() && !draftPics.get(aiId)?.length;
    if (mode === "ask" && empty())
      setTimeout(() => {
        if (document.activeElement !== input && empty())
          (chatOpened.delete(aiId), row.classList.remove("opened"));
      }, 150);
  });
  input.addEventListener("keydown", (e) => {
    // Enter sends (Shift+Enter: a new line); on a phone Enter is a new line, the button sends
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !coarse())
      (e.preventDefault(), submit());
    if (e.key === "Escape") input.blur();
  });
  // a pasted picture joins the box (what's typed stays where it is)
  input.addEventListener("paste", (e) => {
    const files = mediaIn(e.clipboardData?.items);
    if (!files.length) return;
    e.preventDefault();
    const t = e.clipboardData?.getData("text/plain") ?? "";
    if (t && !/^https?:\/\/\S+$/.test(t.trim()))
      input.setRangeText(t, input.selectionStart, input.selectionEnd, "end");
    addPics(files);
  });
  // …and so does one dropped on it (left to the browser, it would open the picture instead of the app)
  row.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  });
  row.addEventListener("drop", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    addPics(mediaIn(e.dataTransfer.files));
  });
  // pick pictures in the tap itself (iOS only opens the picker from a tap), then on to the dialog with them
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = "image/*,video/*";
  picker.multiple = true;
  picker.hidden = true;
  picker.addEventListener("change", () => {
    const files = mediaIn(picker.files);
    picker.value = "";
    addPics(files);
  });
  // (a real click, not onTap: that is what opens the picker everywhere)
  pic.addEventListener("mousedown", (e) => e.preventDefault());
  pic.addEventListener("click", (e) => (e.preventDefault(), picker.click()));
  onTap(go, () => go.disabled || submit());
  box.append(input, pic, go, picker);
  if (doIt) box.append(doIt);

  if (mode === "ask") {
    const open = document.createElement("button");
    open.type = "button";
    open.className = "ai-chat-open";
    open.innerHTML =
      mode === "ask"
        ? `${ICON_ASK}<span>Ask about this</span>`
        : `${ICON_REPLY}<span>Follow up</span>`;
    open.title =
      mode === "ask"
        ? "Ask an AI about this before you decide: it answers under it, and the to-do stays yours (not handed to AI)"
        : `Reply to ${who}: your follow-up becomes a new to-do under this one`;
    onTap(open, () => {
      chatOpened.add(aiId);
      row.classList.add("opened");
      sync();
      input.focus();
    });
    const doNow = document.createElement("button");
    doNow.type = "button";
    doNow.className = "ai-chat-open ai-chat-go";
    doNow.innerHTML = `${ICON_PLAY}<span>Do it</span>`;
    doNow.title =
      "Hand it to AI to do it now (Ready for AI) – no need to ask first";
    onTap(doNow, () => send({ text: "", go: true }));
    row.append(doNow, open);
    if (canTake) {
      const mine = document.createElement("button");
      mine.type = "button";
      mine.className = "ai-chat-open";
      mine.innerHTML = `${ICON_ME}<span>I’ll do it</span>`;
      mine.title = "Not for AI: it goes to your own to-dos";
      onTap(mine, () =>
        mine.dispatchEvent(
          new CustomEvent("ai-quick", { bubbles: true, detail: { aiId, act: "mine" } satisfies QuickTap }),
        ),
      );
      row.append(mine);
    }
    if (chatOpened.has(aiId) || input.value || draftPics.get(aiId)?.length)
      row.classList.add("opened");
  }
  if (asked.length) {
    const how = document.createElement("div");
    how.className = "ai-ask-how";
    how.textContent =
      one
        ? "Tap an answer or write your own, then send it with the arrow."
        : "Answer each one above, then send them all with the arrow.";
    row.append(how);
  }
  row.append(thumbs, box);
  showPics();
  // the dialog closed without sending: its text and pictures show here again
  const boxes = liveBoxes.get(aiId) ?? new Map<HTMLElement, () => void>();
  boxes.set(row, () => {
    input.value = drafts.get(aiId) ?? "";
    showPics();
    if (input.value || draftPics.get(aiId)?.length) row.classList.add("opened");
    sync();
  });
  liveBoxes.set(aiId, boxes);
  requestAnimationFrame(() => {
    sync();
    if (chatFocus === aiId && document.activeElement !== input)
      input.focus({ preventScroll: true });
  });
  return row;
}

// lucide's icons, as markup for the box (it's plain DOM, drawn by the editor)
export const svg = (d: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON_TREE = svg(
  '<rect x="3" y="9" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M9 12h3M15 6h-3v12h3"/>',
);
const ICON_SEND = svg('<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>');
const ICON_IMAGE = svg(
  '<path d="M16 5h6"/><path d="M19 2v6"/><path d="M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/><circle cx="9" cy="9" r="2"/>',
);
const ICON_ASK = svg(
  '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
);
const ICON_PLAY = svg('<polygon points="6 3 20 12 6 21 6 3"/>');
const ICON_ME = svg('<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>');
const ICON_REPLY = svg(
  '<path d="M15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>',
);

export function pillPlugin() {
  return new Plugin<DecorationSet>({
    key: pillKey,
    state: {
      init: (_, state) => pills(state.doc),
      apply: (tr, old) => {
        if (tr.getMeta(pillKey)) return pills(tr.doc);
        if (!tr.docChanged) return old;
        // Ordinary typing and drafts without ids cannot change dependencies or status labels.
        const at = inlineEdit(tr);
        if (!at) return pills(tr.doc);
        for (let d = at.depth - 1; d > 0; d--) {
          const node = at.node(d);
          if (node.type.name === "taskItem" && (node.attrs.aiId || node.attrs.aiAfter)) return pills(tr.doc);
        }
        return old.map(tr.mapping, tr.doc);
      },
    },
    props: { decorations: (state) => pillKey.getState(state) },
    // what holds a to-do up in another note comes with the queue: the cards are looked at again when that changes
    // (only a header that says something else is drawn again)
    view: (view) => {
      let drawn = awaySays();
      let kin = relatedStore.get().by;
      const look = () => {
        const now = awaySays();
        const by = relatedStore.get().by;
        if ((now === drawn && by === kin) || view.isDestroyed || view.composing) return;
        drawn = now;
        kin = by;
        view.dispatch(view.state.tr.setMeta(pillKey, true));
      };
      const stops = [aiQueueStore.subscribe(look), relatedStore.subscribe(look)];
      return { destroy: () => stops.forEach((stop) => stop()) };
    },
  });
}

/** What the queue says about waiting to-dos, to see when it changed. */
let saysFor: unknown = null;
let says = "";
function awaySays(): string {
  const { q } = aiQueueStore.get();
  if (q !== saysFor) {
    saysFor = q;
    says = JSON.stringify((q?.items ?? []).filter((t) => t.state === "waiting").map((t) => [t.aiId, t.after, t.why?.map((w) => [w.kind, w.aiId, w.text])]));
  }
  return says;
}
