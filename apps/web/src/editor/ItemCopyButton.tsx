import { useEffect, useRef, useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  Copy,
  CopyPlus,
  Cpu,
  FileInput,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Link,
  MoreHorizontal,
  Plus,
  Trash2,
} from "lucide-react";
import type { Transaction } from "@tiptap/pm/state";
import type * as Y from "yjs";
import { copyChecklistItem, inlineText } from "./checklistCopy";
import { handToAi, startNow } from "./aiTask";
import type { HeadTap } from "./aiHead";
import { itemHere } from "./itemButtonsRoom";
import {
  addItemBelow,
  canMove,
  deleteItem,
  duplicateItem,
  itemAt,
  itemsUnder,
  moveItem,
} from "./itemActions";
import { pickForItem } from "./addFiles";
import { Popover } from "../components/Popover";
import { MoveToNoteDialog } from "../components/MoveToNoteDialog";
import { getNotes, itemLabel, newId, readNote } from "@nodaro/core";
import { useYourAi } from "../lib/aiApps";
import { refreshAiQueue, useAiQueue } from "../lib/aiQueue";
import { isSyncConfigured } from "../lib/settings";
import { showActionToast, showToast } from "../lib/toast";
import { copyItemLink } from "../lib/copyNoteLink";
import { savedWords } from "../lib/liveItems";
import { workspaceDoc } from "../lib/workspace";
import { grabTodo } from "../lib/todoGrab";
import { moveToNote } from "../lib/moveToNote";

/**
 * A small ⋯ button next to the checklist item the cursor is in, with the item's
 * menu: copy it, or a link to it (a plain tap, which iOS lets copy – pressing and holding the
 * checkbox does too, where it can), add an item below, duplicate, move up or
 * down, indent or outdent, give it to your AI, delete it (what's under it moves up). It sits at the right edge, level with the item's first line,
 * in room kept free beside that line only (itemButtonsRoom.ts) – so it doesn't
 * move as you type and is never over what you're reading or editing, while the
 * rest of the item still uses the note's whole width.
 * An AI card has its ⋯ (and Ready for AI) in its header instead (aiHead.ts): this opens the same menu from there.
 */
export function ItemCopyButton({
  editor,
  doc,
  noteId,
}: {
  editor: Editor;
  doc: Y.Doc | null;
  noteId: string;
}) {
  const at = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e.isFocused && e.isEditable ? itemHere(e.state) : null,
    equalityFn: (a, b) =>
      a?.item === b?.item && a?.end === b?.end && a?.ai === b?.ai,
  });
  const focused = useEditorState({
    editor,
    selector: ({ editor: e }) => e.isFocused,
  });
  // the note losing focus hides it – but not under a tap already on its way (iOS can blur first):
  // the item it was at is kept a moment. While you're typing it's always where the text is now
  // (never a frame behind, where the text was before a backspace), and gone at once out of an item.
  // A ref, not state: `at` changes with every letter typed in an item, and setting state for each in an
  // effect left React an update still waiting after every key. Typed fast enough, 50 in a row made it stop
  // with "Maximum update depth exceeded" (#185), in whichever component happened to update next.
  const kept = useRef(at);
  const [, dropKept] = useState(0);
  useEffect(() => {
    if (at || focused) {
      kept.current = at;
      return;
    }
    if (!kept.current) return;
    const t = setTimeout(() => {
      kept.current = null;
      dropKept((n) => n + 1);
    }, 600);
    return () => clearTimeout(t);
  }, [at, focused]);
  const shown = at ?? (focused ? null : kept.current);
  // a tick for a moment once it's copied
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const onCopied = (ok: boolean) => {
    if (!ok) return;
    const b = headButton.current;
    if (b) {
      b.classList.add("copied");
      setTimeout(() => b.classList.remove("copied"), 1400);
      return;
    }
    setCopied(true);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1400);
  };
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  // (only when it's showing: setting it at every item passed is the same trap as `kept` above)
  useEffect(() => {
    if (copied) setCopied(false);
  }, [shown?.item]);
  const copy = (item: number) =>
    copyChecklistItem(editor.view, item, doc, onCopied);
  // the item's menu: kept open for the item it was opened on, even when the note loses focus
  const [menu, setMenu] = useState<{ item: number; rect: DOMRect } | null>(
    null,
  );
  // "Move to another note…": the to-do's id (given one first, if it had none)
  const [moving, setMoving] = useState<string | null>(null);
  const yourAi = useYourAi();
  useCardNumbers(editor);
  // a tap on ⋯ while its menu is open closes it (the menu already closed itself as the finger went down)
  const closedAt = useRef(0);
  const closeMenu = () => ((closedAt.current = Date.now()), setMenu(null));
  const toggleMenu = (item: number) => {
    if (menu || Date.now() - closedAt.current < 500) return closeMenu();
    headButton.current = null;
    if (button.current)
      setMenu({ item, rect: button.current.getBoundingClientRect() });
  };
  // ⋯ and Ready for AI in an AI card's header
  const fromHead = useRef({
    menu: (_: HeadTap) => {},
    press: (_: HeadTap) => {},
    ready: (_: HeadTap) => {},
  });
  // the header button its menu was opened from: it ticks when the item is copied
  const headButton = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const dom = editor.view.dom;
    const tap = (e: Event) => (e as CustomEvent<HeadTap>).detail;
    const onMenu = (e: Event) => fromHead.current.menu(tap(e));
    const onPress = (e: Event) => fromHead.current.press(tap(e));
    const onReady = (e: Event) => fromHead.current.ready(tap(e));
    dom.addEventListener("ai-item-menu", onMenu);
    dom.addEventListener("ai-item-press", onPress);
    dom.addEventListener("ai-item-ready", onReady);
    return () => {
      dom.removeEventListener("ai-item-menu", onMenu);
      dom.removeEventListener("ai-item-press", onPress);
      dom.removeEventListener("ai-item-ready", onReady);
    };
  }, [editor]);
  const toggleRef = useRef(toggleMenu);
  toggleRef.current = toggleMenu;
  // a touch is the button's own: the note keeps its focus (and keyboard), the menu opens as the finger lifts
  const button = useRef<HTMLButtonElement | null>(null);
  const latest = useRef(shown);
  latest.current = shown;
  useEffect(() => {
    const b = button.current;
    if (!b) return;
    let down: { x: number; y: number } | null = null;
    const start = (e: TouchEvent) => {
      e.preventDefault();
      down = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const end = (e: TouchEvent) => {
      e.preventDefault();
      const t = e.changedTouches[0];
      const d = down;
      down = null;
      if (
        !d ||
        grabbed.current ||
        !latest.current ||
        Math.hypot(t.clientX - d.x, t.clientY - d.y) > 12
      )
        return;
      toggleRef.current(latest.current.item);
    };
    b.addEventListener("touchstart", start, { passive: false });
    b.addEventListener("touchend", end, { passive: false });
    return () => {
      b.removeEventListener("touchstart", start);
      b.removeEventListener("touchend", end);
    };
  }, [Boolean(shown), editor, doc]);
  // follow the text as the note scrolls or the keyboard moves things
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!shown) return;
    const r = () => redraw((n) => n + 1);
    window.addEventListener("scroll", r, { capture: true, passive: true });
    window.addEventListener("resize", r);
    window.visualViewport?.addEventListener("resize", r);
    return () => {
      window.removeEventListener("scroll", r, { capture: true });
      window.removeEventListener("resize", r);
      window.visualViewport?.removeEventListener("resize", r);
    };
  }, [shown]);
  // a plain to-do gets an id first, so it can be found in the note's data (and linked to, like any blocker)
  const idOf = (item: number) => {
    const node = editor.state.doc.nodeAt(item - 1);
    if (!node || node.type.name !== "taskItem") return null;
    let id = node.attrs.aiId as string | null;
    if (!id) {
      id = newId();
      editor.view.dispatch(
        editor.state.tr.setNodeAttribute(item - 1, "aiId", id),
      );
    }
    return id;
  };
  // press ⋯ and move: the to-do card comes up under the pointer, to drop on a note in the list (todoGrab.ts)
  const grabbed = useRef(false);
  const pressGrab = (e: React.PointerEvent | PointerEvent, item: number) => {
    grabbed.current = false;
    if (!editor.isEditable || (e.pointerType === "mouse" && e.button !== 0)) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const id0 = e.pointerId;
    const far = e.pointerType === "mouse" ? 5 : 8;
    const stop = () => {
      removeEventListener("pointermove", move, true);
      removeEventListener("pointerup", stop, true);
      removeEventListener("pointercancel", stop, true);
    };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id0 || Math.hypot(m.clientX - x0, m.clientY - y0) < far) return;
      stop();
      const source = editor.view.nodeDOM(item - 1);
      const id = idOf(item);
      if (!(source instanceof HTMLElement) || !id) return;
      grabbed.current = true;
      closeMenu();
      grabTodo(
        {
          source,
          fromId: noteId,
          onDrop: (toId) => void moveToNote(noteId, [id], { noteId: toId }),
        },
        x0,
        y0,
        id0,
      );
    };
    addEventListener("pointermove", move, true);
    addEventListener("pointerup", stop, true);
    addEventListener("pointercancel", stop, true);
  };
  fromHead.current = {
    menu: ({ item, button: b }) => {
      if (!editor.isEditable || grabbed.current) return;
      if (menu || Date.now() - closedAt.current < 500) return closeMenu();
      headButton.current = b;
      setMenu({ item, rect: b.getBoundingClientRect() });
    },
    press: ({ item, press }) => press && pressGrab(press, item),
    ready: ({ item }) => editor.isEditable && ready(item),
  };
  const ready = (item: number) => {
    handToAi(editor, item);
    showActionToast(
      "Ready for AI: an automation or a connected AI app picks it up within a minute",
      "Start now",
      () => void startNow(),
    );
  };
  const copyLink = async (item: number) => {
    const first = editor.state.doc.nodeAt(item - 1)?.firstChild;
    const id = idOf(item);
    if (!id) return;
    const meta = getNotes(workspaceDoc).get(noteId);
    const label = itemLabel(first?.isTextblock ? inlineText(first) : "");
    try {
      const saved = savedWords(noteId, label, meta ? readNote(meta).title : "");
      await copyItemLink(noteId, id, saved.label, saved.title);
      onCopied(true);
      showToast(
        "Link to the to-do copied: paste it into a note, or anywhere for its web address",
      );
    } catch {
      showToast("Couldn’t copy the link");
    }
  };
  const startMove = (item: number) => {
    const id = idOf(item);
    if (id) setMoving(id);
  };
  const menuEl = (menu || moving) && (
    <>
      {menu && (
        <ItemMenu
          editor={editor}
          item={menu.item}
          rect={menu.rect}
          yourAi={yourAi}
          onCopy={copy}
          onCopyLink={(i) => void copyLink(i)}
          onMove={startMove}
          onReady={ready}
          onClose={closeMenu}
        />
      )}
      {moving && (
        <MoveToNoteDialog
          fromId={noteId}
          ids={[moving]}
          what="this to-do"
          onClose={() => setMoving(null)}
        />
      )}
    </>
  );
  if (!shown) return menuEl || null;
  let pos: { left: number; top: number };
  try {
    const view = editor.view;
    // (kept for a tap after the note lost focus: only while it still points at that item's text)
    if (
      shown.end > view.state.doc.content.size ||
      view.state.doc.resolve(shown.item).parent.type.name !== "taskItem"
    )
      return menuEl || null;
    // level with the item's first line, in the room kept free at its right end
    // (styles/checklist-items.css: li.item-here): it stays put while you type, never over the text
    const first = view.coordsAtPos(shown.item + 1);
    const box = view.dom.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(view.dom).paddingRight) || 0;
    const right = box.right - pad;
    pos = { left: right - 28, top: (first.top + first.bottom) / 2 - 14 };
    // never over the toolbar above the note (or past its bottom): the item is scrolled out of sight
    const scrollEl = view.dom.closest(".editor-scroll");
    const scroller = scrollEl?.getBoundingClientRect();
    // (the second note's bar lies over the note's top: not over its buttons either)
    const bar = scrollEl?.parentElement
      ?.querySelector(".side-note-bar")
      ?.getBoundingClientRect();
    if (
      scroller &&
      (pos.top < Math.max(scroller.top, bar?.bottom ?? 0) ||
        pos.top + 28 > scroller.bottom)
    )
      return menuEl || null;
  } catch {
    return menuEl || null;
  }
  // ⋯ at the right end of the line; Ready for AI, when offered, just left of it
  return (
    <>
      {shown.ai && (
        <button
          className="item-copy item-ai"
          style={{ left: pos.left - 32, top: pos.top }}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => ready(shown.item)}
          aria-label="Ready for AI"
          title="Ready for AI – hand this to-do to an AI app"
        >
          <Bot size={15} />
        </button>
      )}
      <button
        ref={button}
        className={
          copied ? "item-copy copied" : menu ? "item-copy open" : "item-copy"
        }
        style={{ left: pos.left, top: pos.top }}
        // keep the cursor (and the keyboard) where they are
        // (and press and move to pick the to-do up)
        onPointerDown={(e) => {
          e.preventDefault();
          pressGrab(e, shown.item);
        }}
        onClick={() => !grabbed.current && toggleMenu(shown.item)}
        aria-label={copied ? "Copied" : "Item menu: copy, move, delete…"}
        aria-haspopup="menu"
        aria-expanded={Boolean(menu)}
        title={
          copied
            ? "Copied"
            : "Copy, move, delete… – or drag the to-do onto a note in the list"
        }
      >
        {copied ? (
          <Check size={15} strokeWidth={3} />
        ) : (
          <MoreHorizontal size={16} />
        )}
      </button>
      {menuEl}
    </>
  );
}

/** The ⋯ menu of a checklist item. */
function ItemMenu({
  editor,
  item,
  rect,
  yourAi,
  onCopy,
  onCopyLink,
  onMove,
  onReady,
  onClose,
}: {
  editor: Editor;
  item: number;
  rect: DOMRect;
  yourAi: boolean;
  onCopy: (item: number) => void;
  onCopyLink: (item: number) => void;
  onMove: (item: number) => void;
  onReady: (item: number) => void;
  onClose: () => void;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const state = editor.state;
  const at = itemAt(state, item);
  if (!at) return null;
  const run = (tr: Transaction | null) => {
    if (tr) editor.view.dispatch(tr);
    editor.view.focus();
  };
  // indent and outdent work on the item the cursor is in: put it there if it has moved away
  const inItem = () => {
    const { from } = editor.state.selection;
    return from > at.from && from < at.to
      ? editor.chain()
      : editor.chain().setTextSelection(item + 1);
  };
  const canSink = editor
    .can()
    .chain()
    .setTextSelection(item + 1)
    .sinkListItem("taskItem")
    .run();
  const canLift = editor
    .can()
    .chain()
    .setTextSelection(item + 1)
    .liftListItem("taskItem")
    .run();
  const toDo = !at.node.attrs.aiStatus && at.list.attrs.kind !== "list";
  const nested = itemsUnder(at.node).length > 0;
  return (
    <>
      <span
        ref={anchor}
        style={{
          position: "fixed",
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          pointerEvents: "none",
        }}
      />
      <Popover anchorRef={anchor} align="right" onClose={onClose} keepFocus>
        <button onClick={() => onCopy(item)}>
          <Copy size={16} /> Copy
        </button>
        <button
          onClick={() => onCopyLink(item)}
          title="A link that goes to this to-do, wherever it’s moved to"
        >
          <Link size={16} /> Copy link
        </button>
        <button onClick={() => run(addItemBelow(editor.state, item))}>
          <Plus size={16} /> Add an item below
        </button>
        <button onClick={() => (onClose(), pickForItem(editor, item - 1))}>
          <ImagePlus size={16} /> Add photo or video
        </button>
        <button onClick={() => run(duplicateItem(editor.state, item))}>
          <CopyPlus size={16} /> Duplicate
        </button>
        {canMove(state, item, -1) && (
          <button onClick={() => run(moveItem(editor.state, item, -1))}>
            <ArrowUp size={16} /> Move up
          </button>
        )}
        {canMove(state, item, 1) && (
          <button onClick={() => run(moveItem(editor.state, item, 1))}>
            <ArrowDown size={16} /> Move down
          </button>
        )}
        {canSink && (
          <button
            onClick={() => inItem().focus().sinkListItem("taskItem").run()}
          >
            <IndentIncrease size={16} /> Indent
          </button>
        )}
        {canLift && (
          <button
            onClick={() => inItem().focus().liftListItem("taskItem").run()}
          >
            <IndentDecrease size={16} /> Outdent
          </button>
        )}
        {at.node.attrs.aiStatus !== "working" && (
          <button
            onClick={() => (onClose(), onMove(item))}
            title="Move it, with everything under it, to the end of another note – a Backlog note, say"
          >
            <FileInput size={16} /> Move to another note…
          </button>
        )}
        {toDo && (
          <button
            onClick={() => onReady(item)}
          >
            <Bot size={16} /> Ready for AI
          </button>
        )}
        {toDo && yourAi && (
          <button
            onClick={() => {
              handToAi(editor, item, true);
              showActionToast(
                "Your AI is on it – it reports back under the item",
                "Undo",
                () => void editor.commands.undo(),
              );
            }}
          >
            <Cpu size={16} /> Give it to your AI
          </button>
        )}
        <button
          className="danger"
          onClick={() => {
            run(deleteItem(editor.state, item));
            showActionToast(
              nested
                ? "Deleted the item – what was under it moved up"
                : "Deleted the item",
              "Undo",
              () => void editor.commands.undo(),
            );
          }}
        >
          <Trash2 size={16} /> Delete
        </button>
      </Popover>
    </>
  );
}

/** The numbers on the note's AI cards: the queue kept fresh while there are any, and fetched when one of them moves in it. */
function useCardNumbers(editor: Editor) {
  const queued = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      let s = "";
      e.state.doc.descendants((n) => {
        if (n.type.name === "taskItem" && n.attrs.aiStatus)
          s += `${n.attrs.aiId}:${n.attrs.aiStatus}:${n.attrs.aiPri ?? ""}:${n.attrs.aiAfter ?? ""}:${n.attrs.checked} `;
        return !n.isTextblock;
      });
      return s;
    },
  });
  const any = queued.includes(":ready:");
  useAiQueue(any && isSyncConfigured() ? 60_000 : 0);
  const before = useRef(queued);
  useEffect(() => {
    if (before.current === queued) return;
    before.current = queued;
    if (!isSyncConfigured()) return;
    // once the change has reached the server
    const t = setTimeout(() => void refreshAiQueue(), 1500);
    return () => clearTimeout(t);
  }, [queued]);
}
