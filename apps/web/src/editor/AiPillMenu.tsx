// AI to-dos (aiTask.tsx): the menu of a tapped pill, and the dialog for answering an AI's question.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpToLine,
  Bot,
  Check,
  Clock,
  CheckSquare,
  Cpu,
  Users,
  CornerDownRight,
  Eye,
  FastForward,
  FileDiff,
  FileInput,
  ImagePlus,
  List,
  ListOrdered,
  LocateFixed,
  Play,
  RotateCcw,
  Send,
  Square,
  Undo2,
  Workflow,
  X,
} from "lucide-react";
import {
  FINISHED_FOLDER,
  YOUR_AI,
  effectiveFolderId,
  folderRules,
  isGoAhead,
  noteDocName,
  type AiStatus,
  type ListedModel,
  noteArchived,
} from "@nodaro/core";
import { Popover } from "../components/Popover";
import { refreshAiApps, useYourAi } from "../lib/aiApps";
import { PRIORITIES, levelOf, priorityName } from "../lib/priority";
import { aiQueueStore, moveInQueue, queueRowOf, refreshAfterChange, refreshAiQueue, showSavedForLater } from "../lib/aiQueue";
import { useStore } from "../lib/store";
import { useWorkspace } from "../lib/workspace";
import type { QuickTap } from "./aiHead";
import { PriorityMark } from "../components/PriorityMark";
import { showActionToast, showToast } from "../lib/toast";
import { watchAiWork } from "../lib/terminal";
import { namesCommit, reviewChanges } from "../lib/review";
import { isSyncConfigured } from "../lib/settings";
import { api } from "../lib/api";
import { putAwayFinished } from "../lib/putAway";
import { openRelated } from "../lib/board";
import { relatedStore, useRelatedCounts } from "../lib/related";
import { SORTED_HINT, keepSorted, sortedState } from "../lib/keepSorted";
import { markDone } from "../lib/markDone";
import { readOnlyNote } from "../lib/readOnly";
import { sync } from "../lib/sync";
import { SaveLaterDialog } from "../components/SaveLaterDialog";
import { MoveToNoteDialog } from "../components/MoveToNoteDialog";
import { openItem } from "../lib/itemJump";
import { closeKeyboard, holdCaretScroll, keyboard } from "../lib/keyboard";
import { putAwayView } from "./holdPlace";
import { flashItem } from "./itemFlash";
import { openSection } from "./sectionFold";
import { addAttachment, fitsUpload } from "../lib/attachments";
import {
  by,
  knownItems,
  afterOf,
  waitsOf,
  waitedOn,
  finishedIn,
  heldText,
  label,
  clip,
  mediaIn,
} from "./aiShared";
import { type ChatMode, type ChatSend, keepDraft, draftOf } from "./aiPills";
import {
  patchItem,
  cleared,
  readyAgain,
  markedDone,
  repeatsItem,
  askedOf,
  questionOf,
  replyOf,
  itemTextOf,
  answerItem,
  messageItem,
  askItem,
  doItem,
  followUp,
  startNow,
  orderChoices,
  toggleAfter,
  type LinePart,
} from "./aiActions";
import { answerPanel, clearPicks, composeAnswer, hasPicks, type Question } from "./aiQuestions";

const CLAUDE_MODELS: { value: string; name: string; hint: string }[] = [
  { value: "fable", name: "Fable", hint: "hardest work" },
  { value: "opus", name: "Opus", hint: "most work" },
  { value: "sonnet", name: "Sonnet", hint: "small, clear jobs" },
  { value: "haiku", name: "Haiku", hint: "quick edits" },
];
/** What a note's to-dos can run on (server: modelsForNote): Claude's four, and the lists of automations on Codex or other providers. */
interface NoteModels {
  claude: boolean;
  models: ListedModel[];
  /** "Who does what": the kinds of job of the projects that see this note (none: an older server) */
  kinds?: { id: string; name: string; about: string }[];
}
const ONLY_CLAUDE: NoteModels = { claude: true, models: [] };
const CLAUDE_NAMES = new Set(CLAUDE_MODELS.map((m) => m.value));

/** Brought back from Saved for later; and done what a 👉 For you needed. */
const NOT_LATER = { aiLater: null, aiLaterWhy: null };
const HANDLED = { aiNeeds: null, ...NOT_LATER };

/** The menu of a tapped pill. */
export function AiPillMenu({
  editor,
  noteId,
}: {
  editor: Editor;
  noteId: string;
}) {
  const [open, setOpen] = useState<{ aiId: string; rect: DOMRect } | null>(
    null,
  );
  // answering a question: a dialog of its own (a menu closes when the keyboard scrolls the page)
  const [answering, setAnswering] = useState<{
    aiId: string;
    question: string | LinePart[];
    by: string;
    mode: ChatMode;
    text?: string;
    files?: File[];
  } | null>(null);
  // the menu's second page: priority and what it comes after
  const [ordering, setOrdering] = useState(false);
  // or its page for the model
  const [choosing, setChoosing] = useState(false);
  // or for the kind of job
  const [sorting, setSorting] = useState(false);
  // (null: not known, or not yet)
  const [known, setKnown] = useState<NoteModels | null>(null);
  const offered = known ?? ONLY_CLAUDE;
  const menuOpen = open !== null;
  useEffect(() => {
    if (!menuOpen || !isSyncConfigured()) return;
    let gone = false;
    api<NoteModels>("GET", `/api/notes/${noteId}/ai-models`).then(
      (r) => !gone && setKnown(r),
      () => !gone && setKnown(null),
    );
    return () => {
      gone = true;
    };
  }, [menuOpen, noteId]);
  // "Move to another note…": the to-do's id
  const [moving, setMoving] = useState<string | null>(null);
  // "Save for later…": the to-do, and the reason it has
  const [saving, setSaving] = useState<{ aiId: string; why: string } | null>(null);
  // a note in the archive or in a folder left out of search isn't in Tasks › AI (the server's noteFilter)
  const ws = useWorkspace();
  const unlisted = useMemo(() => {
    const note = ws.openNotes.find((n) => n.id === noteId);
    const rules = folderRules(ws.folders);
    const folder = note && effectiveFolderId(note, new Set(rules.keys()));
    return Boolean((note && noteArchived(note, rules)) || (folder && rules.get(folder)?.noSearch));
  }, [ws, noteId]);
  const [, redraw] = useState(0);
  const yourAi = useYourAi();
  // its number in the queue, on the priority page
  useStore(aiQueueStore, (s) => s.q);
  useRelatedCounts(noteId);
  const kin = useStore(relatedStore, (s) => s.by);
  const [shifting, setShifting] = useState(false);
  const puttingAway = useRef(new Set<string>());
  // a tap on the button whose menu is open closes it (the menu already closed itself as the finger went down)
  // (known by what it is: a card drawn again meanwhile has a new button there)
  const shut = useRef({ button: "", at: 0 });
  const opener = useRef("");
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const dom = editor.view.dom;
    const on = (e: Event) => {
      const t = e.target as HTMLElement;
      const { aiId, order } = (e as CustomEvent).detail;
      const which = `${aiId}:${order ? "order" : ""}:${t.closest(".ai-foot") ? "foot" : ""}`;
      if (shut.current.button === which && Date.now() - shut.current.at < 500)
        return;
      opener.current = which;
      setOpen({
        aiId: (e as CustomEvent).detail.aiId,
        rect: t.getBoundingClientRect(),
      });
      // the priority symbol goes straight to its page
      setOrdering(Boolean((e as CustomEvent).detail.order));
      setChoosing(false);
      setSorting(false);
      // your AI may have been set up (or the app opened offline) since it last asked
      void refreshAiApps();
    };
    // the box under the item: sent straight from there, or on to the dialog (pictures)
    const onChat = (e: Event) => {
      if (!editor.isEditable) return;
      const c = (e as CustomEvent<ChatSend>).detail;
      let a: Record<string, unknown> | null = null;
      editor.state.doc.descendants((n) => {
        if (a) return false;
        if (n.type.name === "taskItem" && n.attrs.aiId === c.aiId) a = n.attrs;
        return true;
      });
      if (!a) return;
      if (c.dialog) {
        const question =
          c.mode === "answer"
            ? questionOf(editor, c.aiId)
            : c.mode === "reply"
              ? replyOf(editor, c.aiId)
              : c.mode === "ask"
                ? itemTextOf(editor, c.aiId)
                : "";
        setAnswering({
          aiId: c.aiId,
          question,
          by: by(a),
          mode: c.mode,
          text: c.text,
          files: c.files,
        });
      } else {
        const who = by(a);
        const files = c.files ?? [];
        void (async () => {
          try {
            await sendChat(editor, c.aiId, c.mode, who, c.text, await picturesFor(editor, files), Boolean(c.go));
          } catch {
            // nothing lost: back in the box, to send again
            keepDraft(c.aiId, c.text, files);
            showToast("Couldn’t add the pictures or videos – they’re back in the box, try again");
          }
        })();
      }
    };
    // "🔗 … waits for this" tapped: to the one waiting
    const onGoto = (e: Event) =>
      goToItem(editor, (e as CustomEvent<{ aiId: string }>).detail.aiId, false);
    // a card's foot: done in one tap
    let quickAt = 0;
    const onQuick = (e: Event) => {
      if (!editor.isEditable) return;
      const { aiId, act } = (e as CustomEvent<QuickTap>).detail;
      // a double tap is one tap: Put away takes Mark handled's place, and a second Put away would file it twice
      const since = Date.now() - quickAt;
      quickAt = Date.now();
      if (since < 800 || puttingAway.current.has(aiId)) return;
      if (act === "handled") patchItem(editor, aiId, HANDLED);
      else if (act === "mine") patchItem(editor, aiId, { board: "todo" });
      else if (act === "later") setSaving({ aiId, why: "" });
      else if (act === "back") patchItem(editor, aiId, NOT_LATER);
      else {
        puttingAway.current.add(aiId);
        void putAwayFinished(noteId, [aiId], putAwayView(editor)).finally(() =>
          puttingAway.current.delete(aiId),
        );
      }
    };
    // "Review changes" under a ✅ line
    const onReview = (e: Event) =>
      reviewChanges(noteId, (e as CustomEvent<{ aiId: string }>).detail.aiId);
    // "3 to-dos made from this": as a tree
    const onRelated = (e: Event) =>
      openRelated(noteId, (e as CustomEvent<{ aiId: string }>).detail.aiId);
    dom.addEventListener("ai-related", onRelated);
    dom.addEventListener("ai-pill", on);
    dom.addEventListener("ai-chat", onChat);
    dom.addEventListener("ai-goto", onGoto);
    dom.addEventListener("ai-quick", onQuick);
    dom.addEventListener("ai-review", onReview);
    return () => {
      dom.removeEventListener("ai-related", onRelated);
      dom.removeEventListener("ai-pill", on);
      dom.removeEventListener("ai-chat", onChat);
      dom.removeEventListener("ai-goto", onGoto);
      dom.removeEventListener("ai-quick", onQuick);
      dom.removeEventListener("ai-review", onReview);
    };
  }, [editor, noteId]);
  const moveDialog = moving && (
    <MoveToNoteDialog
      fromId={noteId}
      ids={[moving]}
      what="this to-do"
      onClose={() => setMoving(null)}
    />
  );
  const dialog = (answering || moving || saving) && (
    <>
      {moveDialog}
      {saving && (
        <SaveLaterDialog
          text={itemTextOf(editor, saving.aiId)}
          why={saving.why}
          onClose={() => setSaving(null)}
          onSave={(why) => {
            patchItem(editor, saving.aiId, { aiLater: Date.now(), aiLaterWhy: why || null });
            // (the list, if it's on screen: once the server has the note's change)
            setTimeout(() => void refreshAiQueue(), 1_500);
            if (unlisted)
              showToast("Saved for later, here in the note: its folder is left out of search, so Tasks › AI doesn’t list it");
            else showActionToast("Saved for later – it’s in Tasks › AI", "Show", showSavedForLater);
          }}
        />
      )}
      {answering && (
        <AnswerDialog
          {...answering}
          asked={answering.mode === "answer" ? askedOf(editor, answering.aiId) : []}
          onFollow={(l) => {
            setAnswering(null);
            const ext = editor.extensionManager.extensions.find((x) => x.name === "noteLink");
            (ext?.options.onOpen as ((id: string, find?: string, item?: string) => void) | undefined)?.(
              l.noteId,
              l.find || undefined,
              l.item || undefined,
            );
          }}
          onClose={() => setAnswering(null)}
          onSend={async (text, files, go) => {
            await sendChat(
              editor,
              answering.aiId,
              answering.mode,
              answering.by,
              text,
              await picturesFor(editor, files),
              go,
            );
            setAnswering(null);
          }}
        />
      )}
    </>
  );
  if (!open) return dialog || null;
  let attrs: Record<string, unknown> | null = null;
  // one of its ✅ lines names a commit
  let committed = false;
  editor.state.doc.descendants((n) => {
    if (attrs) return false;
    if (n.type.name === "taskItem" && n.attrs.aiId === open.aiId) {
      attrs = n.attrs;
      n.forEach((c) => (committed ||= c.type.name === "paragraph" && namesCommit(c.textContent.trim())));
    }
    return true;
  });
  if (!attrs) return dialog || null;
  const a = attrs as Record<string, unknown>;
  const waits = waitsOf(a, knownItems(editor.state.doc));
  const l = label(a, Date.now(), waits);
  const behind = waits.open.length + waits.away.length;
  const pri =
    a.aiPri === "force" || a.aiPri === "high" || a.aiPri === "low"
      ? (a.aiPri as "force" | "high" | "low")
      : null;
  const status = a.aiStatus as AiStatus;
  const choices: { value: string | null; name: string; hint: string }[] = [
    { value: null, name: "Auto", hint: "as the automation says" },
    ...(offered.claude ? CLAUDE_MODELS : []),
    ...offered.models.map((m) => ({ value: m.id, name: m.id, hint: m.size })),
  ];
  const wanted = typeof a.aiModel === "string" && a.aiModel ? a.aiModel : null;
  // (offline, or an older server: the one it has is kept as it is)
  if (!known && wanted && !CLAUDE_NAMES.has(wanted)) choices.push({ value: wanted, name: wanted, hint: "" });
  // one its automation doesn't have (any more): it runs on Auto
  const model = choices.some((m) => m.value === wanted) ? wanted : null;
  // one that's gone counts as everything else
  const kind = offered.kinds?.find((k) => k.id === a.aiKind)?.id ?? null;
  const close = () => {
    shut.current = { button: opener.current, at: Date.now() };
    setOpen(null);
  };
  const editable = editor.isEditable;
  // a waited-for to-do that's only yours to finish: marked done from here, as in Held up by you
  const markButton = (id: string) => {
    const h = waits.held.find((x) => x.id === id);
    if (!h?.text || (h.kind !== "todo" && h.kind !== "dropped") || !isSyncConfigured()) return null;
    if (h.noteId ? readOnlyNote(h.noteId) : !editable) return null;
    // (the server can't read an encrypted note, so it can't check anything off there)
    if (sync.modeFor(noteDocName(h.noteId ?? noteId)).kind !== "plain") return null;
    return (
      <button
        onClick={() => {
          close();
          void markDone({ noteId: h.noteId ?? noteId, aiId: id })
            .catch((e: Error) => showToast(`Couldn’t do that: ${e.message}`))
            .then(refreshAfterChange);
        }}
        title="Already finished? This checks it off in its note"
      >
        <Check size={16} />{" "}
        <span className="ai-order-text">Mark done: “{clip(h.text, 50)}”</span>
      </button>
    );
  };
  // (needs: of those, still flagged For you)
  const { count: finished, needs: needsYou } = finishedIn(editor.state.doc);
  // its place in the queue, when it's free to start: moved from the priority page
  const row = l.cls === "ready" ? queueRowOf(open.aiId) : null;
  const shift = async (to: number) => {
    setShifting(true);
    try {
      const p = await moveInQueue(open.aiId, to);
      if (p !== undefined && levelOf(p) !== levelOf(pri))
        showToast(
          `Moved – now ${priorityName(p).toLowerCase()} priority, like the ones around it`,
        );
    } catch (e) {
      showToast(`Couldn’t move it: ${(e as Error).message}`);
    } finally {
      setShifting(false);
    }
  };
  const act = (patch: Record<string, unknown>) => {
    patchItem(editor, open.aiId, patch);
    close();
  };
  return (
    <>
      <span
        ref={anchor}
        style={{
          position: "fixed",
          left: open.rect.left,
          top: open.rect.top,
          width: open.rect.width,
          height: open.rect.height,
          pointerEvents: "none",
        }}
      />
      <Popover anchorRef={anchor} align="left" onClose={close} keepFocus>
        {sorting ? (
          <>
            <button data-keep-open onClick={() => setSorting(false)}>
              <ArrowLeft size={16} /> Back
            </button>
            <div className="menu-label">Kind of job (it says which AI does it: Workspace → Automations → Who does what)</div>
            {[{ id: null, name: "Everything else", about: "" }, ...(offered.kinds ?? [])].map((k) => (
              <button
                key={k.id ?? ""}
                role="menuitemradio"
                aria-checked={kind === k.id}
                title={k.about}
                onClick={() => act({ aiKind: k.id })}
              >
                {kind === k.id ? (
                  <Check size={16} />
                ) : (
                  <span style={{ width: 16, flex: "none" }} />
                )}{" "}
                {k.name}
              </button>
            ))}
          </>
        ) : choosing ? (
          <>
            <button data-keep-open onClick={() => setChoosing(false)}>
              <ArrowLeft size={16} /> Back
            </button>
            <div className="menu-label">
              {offered.models.length || !offered.claude
                ? "Model for this to-do (from its automation’s list)"
                : "Claude model for this to-do (used when an automation runs it on Claude)"}
              {wanted && !model
                ? `. ${wanted} isn’t on the list any more, so it runs on Auto.`
                : ""}
            </div>
            {choices.map((m) => (
              <button
                key={m.name}
                role="menuitemradio"
                aria-checked={model === m.value}
                onClick={() => act({ aiModel: m.value })}
              >
                {model === m.value ? (
                  <Check size={16} />
                ) : (
                  <span style={{ width: 16, flex: "none" }} />
                )}{" "}
                {m.name}
                <span className="menu-hint">{m.hint}</span>
              </button>
            ))}
          </>
        ) : ordering ? (
          <>
            <button data-keep-open onClick={() => setOrdering(false)}>
              <ArrowLeft size={16} /> Back
            </button>
            <div className="menu-label">
              Priority (agents take Force first, then High; Low last)
            </div>
            <div
              className="ai-order-pri"
              role="radiogroup"
              aria-label="Priority"
            >
              {PRIORITIES.map(({ value: v, name, hint }) => (
                <button
                  key={name}
                  data-keep-open
                  role="radio"
                  aria-checked={pri === v}
                  className={pri === v ? "on" : ""}
                  title={hint}
                  disabled={!editable}
                  onClick={() => {
                    patchItem(editor, open.aiId, { aiPri: v });
                    // the queue takes a moment to have it (useCardNumbers): no moving by the old order meanwhile
                    setShifting(true);
                    setTimeout(() => setShifting(false), 2200);
                    redraw((x) => x + 1);
                    // forced: start an automation for it now (your AI's server puts it first in its queue itself)
                    if (
                      v === "force" &&
                      pri !== "force" &&
                      a.aiFor !== YOUR_AI &&
                      l.cls === "ready"
                    )
                      void startNow();
                  }}
                >
                  <PriorityMark priority={v} silent />
                  {name}
                </button>
              ))}
            </div>
            {editable && row && row.refs.length > 1 && (
              <>
                <div className="menu-label">
                  Number {row.at + 1} of {row.refs.length} in the queue
                </div>
                <div className="ai-order-pri" role="group" aria-label="Move it in the queue">
                  {(
                    [
                      ["Do next", ArrowUpToLine, row.first, row.first ? "To the front, after the Force ones" : "Do it next: to the front of the queue"],
                      ["Earlier", ArrowUp, row.at - 1, "One place earlier"],
                      ["Later", ArrowDown, row.at + 1, "One place later"],
                    ] as const
                  ).map(([name, Icon, to, hint]) => (
                    <button
                      key={name}
                      data-keep-open
                      title={hint}
                      disabled={shifting || to === row.at || to < row.first || to >= row.refs.length}
                      onClick={() => void shift(to)}
                    >
                      <Icon size={16} />
                      {name}
                    </button>
                  ))}
                </div>
              </>
            )}
            {editable && sortedState(noteId) !== null && (
              <button
                data-keep-open
                role="menuitemcheckbox"
                aria-checked={sortedState(noteId)!}
                title={SORTED_HINT}
                onClick={() => (keepSorted(noteId, !sortedState(noteId)), redraw((x) => x + 1))}
              >
                {sortedState(noteId) ? <CheckSquare size={16} /> : <Square size={16} />} Keep this note’s AI to-dos sorted
              </button>
            )}
            {pri === "force" && waits.open.length > 0 && (
              <div className="menu-label">
                It still waits for the to-dos it comes after below.
              </div>
            )}
            <div className="menu-label">
              Comes after (no agent starts it before these are done)
            </div>
            {(() => {
              const choices = orderChoices(editor, open.aiId);
              if (!choices.length)
                return (
                  <div className="menu-label">
                    No other open to-dos in this note.
                  </div>
                );
              return choices.map((c) => (
                <button
                  key={c.pos}
                  data-keep-open
                  role="menuitemcheckbox"
                  aria-checked={c.chosen}
                  disabled={!editable || (c.loops && !c.chosen)}
                  title={
                    c.loops && !c.chosen
                      ? "That one already comes after this one"
                      : undefined
                  }
                  onClick={() => (
                    toggleAfter(editor, open.aiId, c.pos),
                    redraw((x) => x + 1)
                  )}
                >
                  {c.chosen ? <CheckSquare size={16} /> : <Square size={16} />}{" "}
                  <span className="ai-order-text">{clip(c.text, 70)}</span>
                </button>
              ));
            })()}
            {waits.elsewhere > 0 && (
              <div className="menu-label">
                And{" "}
                {waits.elsewhere === 1
                  ? "a to-do"
                  : `${waits.elsewhere} to-dos`}{" "}
                in another note (set by an agent).
              </div>
            )}
          </>
        ) : (
          <>
            {l.cls === "waiting" ? (
              <>
                <div className="menu-label">
                  Not started yet: it comes after{" "}
                  {behind === 1 ? "this to-do" : "these to-dos"}.{" "}
                  {waits.onYou
                    ? `Mark ${behind === 1 ? "it done when it’s" : "them done when they’re"} finished, and this one starts.`
                    : `It starts once ${behind === 1 ? "that is" : "those are"} done.`}
                </div>
                {!waits.onYou && waits.held.length > 0 && (
                  <div className="menu-label">
                    It’s waiting for {waits.held.map((h) => heldText(h, 60)).join("; ")}.
                  </div>
                )}
                {/* those for you first, also the ones further down the line */}
                {waits.held
                  .filter((h) => !waits.openIds.includes(h.id) && !waits.elsewhereRefs.some((r) => r.endsWith(`:${h.id}`)) && h.id !== open.aiId)
                  .map((h) => (
                    <Fragment key={h.id}>
                      <button onClick={() => (close(), h.noteId ? void openItem(h.noteId, h.id) : goToItem(editor, h.id, false))}>
                        <LocateFixed size={16} />{" "}
                        <span className="ai-order-text">Go to {h.text ? `“${clip(h.text, 50)}”` : "the to-do in a locked note"}</span>
                      </button>
                      {markButton(h.id)}
                    </Fragment>
                  ))}
                {waits.openIds.map((id, i) => (
                  <Fragment key={id}>
                    <button onClick={() => (close(), goToItem(editor, id, false))}>
                      <LocateFixed size={16} />{" "}
                      <span className="ai-order-text">
                        Go to “{clip(waits.open[i], 50)}”
                      </span>
                    </button>
                    {markButton(id)}
                  </Fragment>
                ))}
                {editable && (
                  <button
                    onClick={() => act({ aiAfter: null })}
                    title="Forget what it comes after: an agent can pick it up now"
                  >
                    <FastForward size={16} /> Don’t wait – it can start now
                  </button>
                )}
              </>
            ) : (
              <div className="menu-label">{l.title}</div>
            )}
            {/* what it comes after in another note: opened there, at that to-do */}
            {waits.elsewhereRefs.map((r) => (
              <Fragment key={r}>
                <button onClick={() => (close(), void openItem(r.split(":")[0], r.split(":")[1]))}>
                  <LocateFixed size={16} />{" "}
                  <span className="ai-order-text">
                    Go to the to-do it comes after in another note
                  </span>
                </button>
                {l.cls === "waiting" && markButton(r.split(":")[1])}
              </Fragment>
            ))}
            {editable && status === "question" && (
              <>
                <button
                  onClick={() => (
                    setAnswering({
                      aiId: open.aiId,
                      question: questionOf(editor, open.aiId),
                      by: by(a),
                      mode: "answer",
                    }),
                    close()
                  )}
                >
                  <Send size={16} /> Answer the question…
                </button>
                <button onClick={() => act(readyAgain(a))}>
                  <RotateCcw size={16} /> Answered in the note – ready for AI
                  again
                </button>
              </>
            )}
            {editable && status !== "done" && (
              <button
                onClick={() => {
                  // a repeating one others wait for: the server moves it on, which also lets them go
                  if (
                    repeatsItem(editor, open.aiId) &&
                    waitedOn(editor.state.doc, knownItems(editor.state.doc)).has(open.aiId) &&
                    isSyncConfigured() &&
                    sync.modeFor(noteDocName(noteId)).kind === "plain"
                  ) {
                    close();
                    void markDone({ noteId, aiId: open.aiId }, "done")
                      .catch((e: Error) => showToast(`Couldn’t do that: ${e.message}`))
                      .then(refreshAfterChange);
                  } else act(markedDone(editor, open.aiId));
                }}
                title={
                  l.cls === "working"
                    ? "Checks it off now. The AI working on it can’t report on it after this, and what it changed may not be committed"
                    : "Nothing more needed: checks it off, without answering or asking AI again"
                }
              >
                <Check size={16} /> Mark as done
              </button>
            )}
            {status === "working" &&
              l.cls === "working" &&
              a.aiFor !== YOUR_AI &&
              isSyncConfigured() && (
                <button
                  onClick={() => (
                    close(),
                    watchAiWork({
                      key: (a.aiKey as string | null) ?? null,
                      by: by(a),
                      task: open.aiId,
                    })
                  )}
                >
                  <Eye size={16} /> Watch it work
                </button>
              )}
            {isSyncConfigured() && (kin[open.aiId] || afterOf(a).length > 0 || waitedOn(editor.state.doc, knownItems(editor.state.doc)).has(open.aiId)) && (
              <button
                onClick={() => (close(), openRelated(noteId, open.aiId))}
                title="What it was made from, what was made from it, and what waits for what"
              >
                <Workflow size={16} /> Show related to-dos
              </button>
            )}
            {committed && isSyncConfigured() && (
              <button
                onClick={() => (close(), reviewChanges(noteId, open.aiId))}
                title="See what it changed in the code, and say what should be different"
              >
                <FileDiff size={16} /> Review changes
              </button>
            )}
            {editable && status === "done" && Boolean(a.aiNeeds) && (
              <button
                onClick={() => act(HANDLED)}
                title="You've done what it needed: it no longer shows as For you"
              >
                <Check size={16} /> Done – mark it handled
              </button>
            )}
            {editable && (l.cls === "needs" || l.cls === "question") && (
              <button
                onClick={() => (setSaving({ aiId: open.aiId, why: "" }), close())}
                title="You can’t do it yet: it stops counting as waiting on you until you bring it back"
              >
                <Clock size={16} /> Save for later…
              </button>
            )}
            {editable && l.cls === "later" && (
              <>
                <button onClick={() => act(NOT_LATER)} title="Waiting on you again">
                  <Undo2 size={16} /> Bring back
                </button>
                <button
                  onClick={() => (
                    setSaving({ aiId: open.aiId, why: (a.aiLaterWhy as string | null) ?? "" }),
                    close()
                  )}
                >
                  <Clock size={16} /> {a.aiLaterWhy ? "Change the reason…" : "Add a reason…"}
                </button>
                {!unlisted && (
                  <button onClick={() => (close(), showSavedForLater())} title="The list in Tasks › AI">
                    <List size={16} /> Show all saved for later
                  </button>
                )}
              </>
            )}
            {editable && (status === "done" || status === "dropped") && (
              <button
                onClick={() => (
                  setAnswering({
                    aiId: open.aiId,
                    question: replyOf(editor, open.aiId),
                    by: by(a),
                    mode: "reply",
                  }),
                  close()
                )}
              >
                <CornerDownRight size={16} /> Reply with a follow-up…
              </button>
            )}
            {l.cls === "ready" && a.aiFor !== YOUR_AI && (
              <button onClick={() => (close(), void startNow())}>
                <Play size={16} /> Start now
              </button>
            )}
            {editable &&
              (status === "done" ||
                status === "dropped" ||
                l.cls === "ready") &&
              status !== "ready" && (
                <button onClick={() => act(readyAgain(a))}>
                  <RotateCcw size={16} /> Ready for AI again
                </button>
              )}
            {editable && status === "working" && l.cls === "working" && (
              <button onClick={() => act(readyAgain(a))}>
                <RotateCcw size={16} /> Take it back, ready for another agent
              </button>
            )}
            {editable &&
              (yourAi || a.aiFor === YOUR_AI) &&
              (status === "ready" ||
                l.cls === "ready" ||
                status === "question" ||
                status === "dropped") && (
                <button
                  onClick={() =>
                    act({
                      ...readyAgain(a),
                      aiFor: a.aiFor === YOUR_AI ? null : YOUR_AI,
                    })
                  }
                >
                  {a.aiFor === YOUR_AI ? <Bot size={16} /> : <Cpu size={16} />}{" "}
                  {a.aiFor === YOUR_AI
                    ? "Give it to an agent instead (Automations, AI apps)"
                    : "Give it to your AI (a reply in the note, no tools)"}
                </button>
              )}
            {editable &&
              !yourAi &&
              a.aiFor !== YOUR_AI &&
              isSyncConfigured() &&
              l.cls === "ready" && (
                <div className="menu-label">
                  <Cpu size={14} /> To give it to your own AI, set one up for
                  Ask or Compile in Settings › AI agents
                </div>
              )}
            {editable && (status === "done" || status === "dropped") && (
              <button
                onClick={() => (
                  close(),
                  void putAwayFinished(noteId, [open.aiId], putAwayView(editor))
                )}
                title={`${a.aiNeeds ? "Marks its For you step handled and moves" : "Moves"} it, with everything under it, to “${FINISHED_FOLDER}”; a link stays here`}
              >
                <Archive size={16} />{" "}
                {a.aiNeeds ? "Mark handled and put away" : "Put it away"}
              </button>
            )}
            {editable &&
              (status === "done" || status === "dropped") &&
              finished > (l.cls === "later" ? 0 : 1) && (
                <button
                  onClick={() => (close(), void putAwayFinished(noteId, undefined, putAwayView(editor)))}
                  title={`Moves every done or dropped AI to-do in this note to “${FINISHED_FOLDER}”${needsYou ? ", marking their For you steps handled" : ""}`}
                >
                  <Archive size={16} /> Put away all {finished} finished
                  {needsYou
                    ? ` (marks ${needsYou === 1 ? "1 For you" : `${needsYou} For you`} handled)`
                    : ""}
                </button>
              )}
            {editable && status !== "working" && (
              <button
                onClick={() => (close(), setMoving(open.aiId))}
                title="Move it, with everything under it, to the end of another note – a Backlog note, say"
              >
                <FileInput size={16} /> Move to another note…
              </button>
            )}
            {editable && (
              <button onClick={() => act(cleared(a, itemTextOf(editor, open.aiId)))}>
                <X size={16} />{" "}
                {status === "ready"
                  ? "Not for AI"
                  : status === "working"
                    ? "Take it back from AI"
                    : "Clear the AI status"}
              </button>
            )}
            {editable && status !== "done" && status !== "dropped" && (
              <button data-keep-open onClick={() => setOrdering(true)}>
                <ListOrdered size={16} /> Priority and order…
                {pri || afterOf(a).length ? (
                  <span className="menu-hint">
                    {[
                      pri && `${pri}`,
                      afterOf(a).length && `after ${afterOf(a).length}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                ) : null}
              </button>
            )}
            {editable &&
              status !== "done" &&
              status !== "dropped" &&
              a.aiFor !== YOUR_AI &&
              Boolean(offered.kinds?.length) && (
                <button data-keep-open onClick={() => setSorting(true)}>
                  <Users size={16} /> Kind of job…
                  <span className="menu-hint">{offered.kinds?.find((k) => k.id === kind)?.name ?? "everything else"}</span>
                </button>
              )}
            {editable &&
              status !== "done" &&
              status !== "dropped" &&
              a.aiFor !== YOUR_AI &&
              // (its automation has one model for everything: nothing to choose)
              (choices.length > 1 || wanted) && (
                <button data-keep-open onClick={() => setChoosing(true)}>
                  <Cpu size={16} />{" "}
                  {offered.models.length || !offered.claude ? "Model…" : "Claude model…"}
                  <span className="menu-hint">{model ?? "auto"}</span>
                </button>
              )}
            {!editable && (
              <div className="menu-label">
                <Bot size={14} /> This note is read only.
              </div>
            )}
          </>
        )}
      </Popover>
      {dialog}
    </>
  );
}

/** Where the to-do with this id is in the note, or -1. */
export function itemPos(editor: Editor, aiId: string): number {
  let at = -1;
  editor.state.doc.descendants((n, pos) => {
    if (at >= 0) return false;
    if (n.type.name === "taskItem" && n.attrs.aiId === aiId) at = pos;
    return true;
  });
  return at;
}

/**
 * Show the to-do with this id, scrolled into view, and flash it. `focus`: the cursor goes in it too
 * (not when it's reached by a link: on a phone that would pop up the keyboard).
 */
export function goToItem(editor: Editor, aiId: string, focus = true): boolean {
  const at = itemPos(editor, aiId);
  if (at < 0) {
    showToast("That to-do isn’t in this note");
    return false;
  }
  if (focus)
    editor
      .chain()
      .focus()
      .setTextSelection(at + 2)
      .scrollIntoView()
      .run();
  holdCaretScroll();
  const show = (pos: number) => {
    openSection(editor.view, pos);
    flashItem(editor.view, pos);
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  // reached by a link while typing: the keyboard goes first, then one smooth scroll in the full height
  // (scrolled at once, the to-do would end up off the middle as the note grows back)
  if (!focus && keyboard.get().open)
    void closeKeyboard().then(() => {
      if (editor.isDestroyed) return;
      const now = itemPos(editor, aiId);
      if (now >= 0) show(now);
    });
  else show(at);
  return true;
}

/** What's written in an AI to-do's box (or its dialog), put in the note. */
async function sendChat(
  editor: Editor,
  aiId: string,
  mode: ChatMode,
  who: string,
  text: string,
  pictures: PMNode[] = [],
  go = false,
) {
  if (mode === "ask" && go) {
    doItem(editor, aiId, text, pictures);
    showActionToast(
      text
        ? "Handed to AI to do it – what you wrote goes with it as instructions"
        : "Handed to AI to do it – Ready for AI",
      "Start now",
      () => void startNow(),
    );
  } else if (mode === "answer") {
    answerItem(editor, aiId, composeAnswer(aiId, askedOf(editor, aiId), text), pictures);
    clearPicks(aiId);
    showToast(
      `Answer sent – the to-do is Ready for AI again, for ${who} to pick up`,
    );
  } else if (mode === "ask") {
    askItem(editor, aiId, text, pictures);
    showActionToast(
      "Question sent – an AI answers under it, and it stays yours to decide",
      "Start now",
      () => void startNow(),
    );
  } else if (mode === "message") {
    messageItem(editor, aiId, text, pictures);
    showToast(`Sent – ${who} reads it before it finishes`);
  } else {
    followUp(editor, aiId, text, pictures);
    showActionToast(
      "Follow-up added to the to-do – Ready for AI again",
      "Start now",
      () => void startNow(),
    );
  }
}

/** Pictures and videos for an answer: stored like any in a note (synced up later), as its nodes. */
async function picturesFor(editor: Editor, files: File[]): Promise<PMNode[]> {
  const out: PMNode[] = [];
  const image = editor.state.schema.nodes.image;
  if (!image) return out;
  for (const f of files) {
    const attachmentId = await addAttachment(f, f.name);
    if (f.type.startsWith("video/")) {
      out.push(editor.state.schema.nodes.file.create({ attachmentId, name: f.name, mime: f.type, size: f.size }));
      continue;
    }
    out.push(
      image.create({
        attachmentId,
        alt: f.name.replace(/\.[^.]+$/, "") || "picture",
      }),
    );
  }
  return out;
}

/** One question's answers to tap, the same as in the note (aiQuestions.ts). */
function AnswerPanel({ aiId, q, onChange }: { aiId: string; q: Question; onChange: () => void }) {
  const at = useRef<HTMLDivElement>(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    const el = answerPanel(aiId, q, q.n !== null, undefined, () => changed.current());
    at.current?.replaceChildren(el);
    // (drawn once: what's tapped is kept outside it)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiId, q.key]);
  return <div ref={at} />;
}

/** The AI's question, and a box for your answer – with pictures, pasted or picked – over the whole app, so the keyboard can't close it. */
function AnswerDialog({
  aiId,
  question,
  by,
  mode,
  text: givenText,
  files: givenFiles,
  asked,
  onClose: close,
  onFollow,
  onSend,
}: {
  aiId: string;
  question: string | LinePart[];
  by: string;
  mode: ChatMode;
  text?: string;
  files?: File[];
  /** its questions with answers to tap */
  asked: Question[];
  onClose: () => void;
  onFollow: (link: Exclude<LinePart, string>) => void;
  onSend: (text: string, files: File[], go?: boolean) => Promise<void> | void;
}) {
  const reply = mode === "reply";
  const message = mode === "message";
  const ask = mode === "ask";
  // what's already in the to-do's box (or left there when this was last closed) carries on here
  const [start] = useState(() => {
    const d = draftOf(aiId);
    return {
      text: givenText ?? d.text,
      files: givenFiles ?? d.files,
    };
  });
  const [text, setText] = useState(start.text);
  const [pics, setPics] = useState<{ file: File; url: string }[]>(() =>
    start.files.map((file) => ({ file, url: URL.createObjectURL(file) })),
  );
  // closed without sending (Cancel, Esc, a tap outside, a link): what was written and added stays, in the to-do's box
  const sent = useRef(false);
  const kept = useRef({ text, files: pics.map((p) => p.file) });
  kept.current = { text, files: pics.map((p) => p.file) };
  const onClose = () => {
    if (!sent.current) keepDraft(aiId, kept.current.text, kept.current.files);
    close();
  };
  const [sending, setSending] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const latest = useRef(pics);
  latest.current = pics;
  useEffect(
    () => () => latest.current.forEach((p) => URL.revokeObjectURL(p.url)),
    [],
  );
  const add = (picked: File[]) => {
    const files = fitsUpload(picked);
    if (!files.length) return;
    setPics((ps) => [
      ...ps,
      ...files.map((file) => ({ file, url: URL.createObjectURL(file) })),
    ]);
  };
  const [answered, setAnswered] = useState(() => hasPicks(aiId, asked));
  const ready = (text.trim() || pics.length || answered) && !sending;
  const goAhead = ask && isGoAhead(text);
  return createPortal(
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog ai-answer"
        role="dialog"
        aria-label={
          ask
            ? "Ask about this to-do"
            : reply
              ? `Reply to ${by}`
              : message
                ? `Message ${by}`
                : `${by}’s question`
        }
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          const files = mediaIn(e.dataTransfer?.files);
          if (files.length) (e.preventDefault(), add(files));
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          // asking: the button pressed says which (Enter: the one suggested, a go-ahead when it reads like one)
          const go =
            ask &&
            ((e.nativeEvent as SubmitEvent).submitter?.dataset.go === "1" ||
              (!(e.nativeEvent as SubmitEvent).submitter && goAhead));
          if (!ready && !go) return;
          setSending(true);
          sent.current = true;
          try {
            await onSend(
              text.trim(),
              pics.map((p) => p.file),
              go,
            );
            // sent: the to-do's box is empty again
            keepDraft(aiId, "", []);
          } catch {
            sent.current = false;
            setSending(false);
            showToast("Couldn’t add the pictures – try again");
          }
        }}
      >
        <h2>
          {ask
            ? "Do it, or ask about it"
            : reply
              ? `Reply to ${by}`
              : message
                ? `Message ${by}`
                : `${by} asks`}
        </h2>
        {question.length > 0 && (
          <p className="ai-answer-q">
            {typeof question === "string"
              ? question
              : question.map((q, i) =>
                  typeof q === "string" ? (
                    q
                  ) : (
                    <button
                      key={i}
                      type="button"
                      className="ai-answer-link"
                      title={`Open “${q.title}” (what you've written here stays in the box)`}
                      onClick={() => {
                        keepDraft(aiId, kept.current.text, kept.current.files);
                        onFollow(q);
                      }}
                    >
                      {q.label || q.title}
                    </button>
                  ),
                )}
          </p>
        )}
        {asked.map((q) => (
          <div key={q.key}>
            {q.n !== null && (
              <p className="ai-answer-q">
                {q.n}. {q.text}
              </p>
            )}
            <AnswerPanel aiId={aiId} q={q} onChange={() => setAnswered(hasPicks(aiId, asked))} />
          </div>
        ))}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const files = mediaIn(e.clipboardData?.items);
            if (!files.length) return;
            e.preventDefault();
            add(files);
            const t = e.clipboardData.getData("text/plain");
            if (t && !/^https?:\/\/\S+$/.test(t.trim())) setText((v) => v + t);
          }}
          rows={6}
          wrap="soft"
          placeholder={
            ask
              ? "Your question… (you can paste a picture too)"
              : reply
                ? "What should happen next…"
                : message
                  ? "Something to add or clarify… (you can paste a picture too)"
                  : asked.length
                    ? asked[0].n === null
                      ? "Or write your own answer… (you can paste a picture too)"
                      : "Anything to add… (you can paste a picture too)"
                    : "Your answer… (you can paste a picture too)"
          }
          aria-label={
            ask
              ? "Your question"
              : reply
                ? "Your follow-up"
                : message
                  ? "Your message"
                  : "Your answer"
          }
          autoFocus
        />
        {pics.length > 0 && (
          <div className="ai-answer-pics">
            {pics.map((p, i) => (
              <span key={p.url}>
                {p.file.type.startsWith("video/") ? (
                  <video src={`${p.url}#t=0.1`} muted playsInline preload="metadata" aria-label={p.file.name} />
                ) : (
                  <img src={p.url} alt={p.file.name} />
                )}
                <button
                  type="button"
                  aria-label={p.file.type.startsWith("video/") ? "Remove this video" : "Remove this picture"}
                  onClick={() => (
                    URL.revokeObjectURL(p.url),
                    setPics((ps) => ps.filter((_, j) => j !== i))
                  )}
                >
                  <X size={14} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="row">
          {ask && (
            <button
              type="submit"
              data-go="1"
              className={goAhead ? "primary" : ""}
              disabled={sending}
              title="Hand it to AI to do – Ready for AI, with what you wrote as instructions"
            >
              <Play size={15} /> Do it
            </button>
          )}
          <button
            type="submit"
            className={goAhead ? "" : "primary"}
            disabled={!ready}
          >
            <Send size={15} /> {ask ? "Just ask" : "Send"}
          </button>
          <button
            type="button"
            onClick={() => pick.current?.click()}
            title="Add a picture, screenshot or video"
          >
            <ImagePlus size={15} /> Picture or video
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <input
            ref={pick}
            type="file"
            accept="image/*,video/*"
            multiple
            hidden
            onChange={(e) => {
              add(mediaIn(e.target.files));
              e.target.value = "";
            }}
          />
        </div>
        <p className="hint">
          {ask
            ? goAhead
              ? "That reads like a go-ahead: Do it hands the to-do to AI, with what you wrote as instructions. Just ask only gets an answer, and nothing is built."
              : "Do it: an AI does the to-do, with what you wrote as instructions. Just ask: an AI answers under it, and the to-do stays yours to decide."
            : reply
              ? `Your follow-up becomes a new to-do right under this one, Ready for AI, with a line saying what it follows up – so ${by} picks it up knowing what it replied.`
              : message
                ? `Your message goes under the to-do. ${by} is shown it at its next step, and before it can finish.`
                : `Your answer goes under the question, and the to-do is ready for AI again: ${by} picks it up with your answer.`}
        </p>
      </form>
    </div>,
    document.body,
  );
}
