/**
 * Picking up a to-do by its ⋯ button and dropping it on a note in the notes list
 * moves it there (moveToNote.ts). Pointer events, not HTML drag and drop: it works
 * the same with a mouse, a pen or a finger, and the whole to-do card comes up
 * under the pointer – lifted with a shadow, a slight tilt, a dashed gap where it
 * was – shrinks toward a note it can go to, and flies into it (or back home).
 *
 * Notes that can take a to-do carry `data-todo-drop="<note id>"` (NoteList).
 */

export interface TodoGrab {
  /** the to-do's element in the note (its <li>) */
  source: HTMLElement;
  /** the note it's in */
  fromId: string;
  /** dropped on a note: move it there */
  onDrop: (toId: string) => void;
}

const LIFT = "scale(1.025) rotate(-1.2deg)";
const OVER = "scale(0.6) rotate(0deg)";
const SPRING = "cubic-bezier(.2,.9,.3,1.15)";

/** Start carrying the to-do from a pointer at (x, y). Ends by itself on pointerup / Escape. */
export function grabTodo(g: TodoGrab, x: number, y: number, pointerId: number) {
  const rect = g.source.getBoundingClientRect();
  const doc = g.source.ownerDocument;

  // the dashed gap the card leaves behind
  const hole = doc.createElement("div");
  hole.className = "todo-grab-hole";
  Object.assign(hole.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${Math.min(rect.height, innerHeight * 0.4)}px`,
  });

  // the card: a copy of the to-do (with what's under it) inside copies of its list and
  // editor, so it keeps the note's look
  const ghost = doc.createElement("div");
  ghost.className = "todo-ghost";
  const list = g.source.parentElement;
  const editor = g.source.closest(".ProseMirror");
  const card = g.source.cloneNode(true) as HTMLElement;
  card.querySelectorAll("[contenteditable]").forEach((el) => el.removeAttribute("contenteditable"));
  let inner: HTMLElement = card;
  if (list) {
    const l = list.cloneNode(false) as HTMLElement;
    l.appendChild(inner);
    inner = l;
  }
  if (editor) {
    const ed = doc.createElement("div");
    ed.className = editor.className;
    ed.appendChild(inner);
    inner = ed;
  }
  ghost.appendChild(inner);
  Object.assign(ghost.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    maxHeight: `${innerHeight * 0.4}px`,
    transformOrigin: `${x - rect.left}px ${y - rect.top}px`,
  });
  doc.body.append(hole, ghost);
  doc.documentElement.classList.add("todo-grabbing");
  // its pointer events come here, even if the ⋯ button goes away under it
  try {
    doc.documentElement.setPointerCapture(pointerId);
  } catch {
    /* the pointer is already up */
  }

  let dx = 0;
  let dy = 0;
  let over: HTMLElement | null = null;
  let frame = 0;
  const place = (t: string) => {
    ghost.style.transform = `translate(${dx}px, ${dy}px) ${t}`;
  };
  // lift: a spring up from where it sat
  place("scale(1)");
  requestAnimationFrame(() => {
    ghost.classList.add("lifted");
    ghost.style.transition = `transform 180ms ${SPRING}, box-shadow 180ms ease, opacity 150ms ease`;
    place(LIFT);
    setTimeout(() => {
      if (!done) ghost.style.transition = `transform 140ms ease-out, box-shadow 180ms ease, opacity 150ms ease`;
    }, 190);
  });
  navigator.vibrate?.(8);

  const target = (px: number, py: number) => {
    const el = doc.elementFromPoint(px, py) as HTMLElement | null;
    const row = el?.closest<HTMLElement>("[data-todo-drop]") ?? null;
    return row && row.dataset.todoDrop !== g.fromId ? row : null;
  };
  // the notes list scrolls when the card is held near its top or bottom edge
  let scroller: HTMLElement | null = null;
  let speed = 0;
  const autoScroll = () => {
    if (scroller && speed) scroller.scrollTop += speed;
    if (!done) requestAnimationFrame(autoScroll);
  };
  requestAnimationFrame(autoScroll);

  let lastX = x;
  let lastY = y;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    e.preventDefault();
    lastX = e.clientX;
    lastY = e.clientY;
    dx = e.clientX - x;
    dy = e.clientY - y;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const row = target(lastX, lastY);
      if (row !== over) {
        over?.classList.remove("todo-drop-on");
        row?.classList.add("todo-drop-on");
        if (row) navigator.vibrate?.(5);
        over = row;
        ghost.classList.toggle("over", Boolean(row));
      }
      place(row ? OVER : LIFT);
      scroller = scrollerAt(doc.elementFromPoint(lastX, lastY) as HTMLElement | null);
      speed = 0;
      if (scroller) {
        const b = scroller.getBoundingClientRect();
        const edge = 40;
        if (lastY < b.top + edge) speed = -Math.ceil((b.top + edge - lastY) / 4);
        else if (lastY > b.bottom - edge) speed = Math.ceil((lastY - (b.bottom - edge)) / 4);
      }
    });
  };

  let done = false;
  const finish = (drop: boolean) => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    removeEventListener("pointermove", move, true);
    removeEventListener("pointerup", up, true);
    removeEventListener("pointercancel", cancel, true);
    removeEventListener("keydown", key, true);
    // a click right after a drop isn't a click on what's under it
    addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener("click", swallow, true), 50);
    doc.documentElement.classList.remove("todo-grabbing");
    const row = drop ? target(lastX, lastY) : null;
    over?.classList.remove("todo-drop-on");
    const clear = () => {
      ghost.remove();
      hole.remove();
    };
    if (row) {
      // fly into the note, which pulses as it takes it
      const b = row.getBoundingClientRect();
      // (kept turning about the point it was held by, so it doesn't jump: its centre lands on the note's)
      const s = 0.08;
      const ox = x - rect.left;
      const oy = y - rect.top;
      const tx = b.left + b.width / 2 - rect.left - ox - s * (ghost.offsetWidth / 2 - ox);
      const ty = b.top + b.height / 2 - rect.top - oy - s * (ghost.offsetHeight / 2 - oy);
      ghost.style.transition = "transform 220ms cubic-bezier(.5,0,.75,0), opacity 220ms ease-in";
      ghost.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
      ghost.style.opacity = "0";
      hole.classList.add("closing");
      row.classList.add("todo-drop-done");
      setTimeout(() => row.classList.remove("todo-drop-done"), 650);
      setTimeout(() => {
        clear();
        g.onDrop(row.dataset.todoDrop!);
      }, 220);
    } else {
      // back to where it was
      ghost.classList.remove("lifted", "over");
      ghost.style.transition = `transform 260ms ${SPRING}, box-shadow 200ms ease`;
      dx = 0;
      dy = 0;
      place("scale(1) rotate(0deg)");
      setTimeout(clear, 270);
    }
  };
  const up = (e: PointerEvent) => e.pointerId === pointerId && finish(true);
  const cancel = (e: PointerEvent) => e.pointerId === pointerId && finish(false);
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    finish(false);
  };
  const swallow = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  addEventListener("pointermove", move, { capture: true, passive: false });
  addEventListener("pointerup", up, true);
  addEventListener("pointercancel", cancel, true);
  addEventListener("keydown", key, true);
}

/** The notes list's scrolling box under the pointer, if any. */
function scrollerAt(el: HTMLElement | null): HTMLElement | null {
  if (!el?.closest(".note-list")) return null;
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight) return n;
    if (n.classList.contains("note-list")) break;
  }
  return null;
}
