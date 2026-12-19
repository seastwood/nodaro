import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import { AI_ATTRS, WHY_PREFIX, getContent, itemsById, moveItems } from "../src";

const para = (text: string) => {
  const p = new Y.XmlElement("paragraph");
  p.insert(0, [new Y.XmlText(text)]);
  return p;
};
const item = (
  text: string,
  id: string,
  after = "",
  kids: Y.XmlElement[] = [],
) => {
  const i = new Y.XmlElement("taskItem");
  i.setAttribute("checked", false as unknown as string);
  i.setAttribute(AI_ATTRS.id, id);
  if (after) i.setAttribute(AI_ATTRS.after, after);
  const list = kids.length ? new Y.XmlElement("taskList") : null;
  if (list) list.insert(0, kids);
  i.insert(0, list ? [para(text), list] : [para(text)]);
  return i;
};
const note = (...items: Y.XmlElement[]) => {
  const d = new Y.Doc();
  const l = new Y.XmlElement("taskList");
  l.insert(0, items);
  getContent(d).insert(0, [l]);
  return d;
};
const afterOf = (d: Y.Doc, id: string) =>
  itemsById(d, [id])[0]?.getAttribute(AI_ATTRS.after);

describe("moveItems", () => {
  it("moves an item with what is under it, with a From line and the reason", () => {
    const src = note(
      item("Keep", "keep001"),
      item("Apple thing", "apple01", "", [item("Sub", "sub0001")]),
    );
    const dst = new Y.Doc();
    const n = moveItems(
      { doc: src, id: "srcnote1", title: "Prompts" },
      { doc: dst, id: "dstnote1", title: "Backlog" },
      itemsById(src, ["apple01"]),
      "Needs a paid Apple account",
    );
    expect(n).toBe(1);
    expect(itemsById(src, ["apple01", "sub0001"])).toHaveLength(0);
    expect(itemsById(src, ["keep001"])).toHaveLength(1);
    const kids = getContent(dst).toArray() as Y.XmlElement[];
    expect(kids.map((k) => k.nodeName)).toEqual([
      "heading",
      "paragraph",
      "paragraph",
      "taskList",
    ]);
    expect(kids[2].toString()).toContain(
      `${WHY_PREFIX} Needs a paid Apple account`,
    );
    expect(itemsById(dst, ["apple01", "sub0001"])).toHaveLength(1);
    expect(itemsById(dst, ["sub0001"])).toHaveLength(1);
  });

  it("keeps the comes-after links working on both sides", () => {
    // b waits for a; c waits for b; a moves; then b moves after it
    const src = note(
      item("A", "aaaaaa1"),
      item("B", "bbbbbb1", "aaaaaa1"),
      item("C", "cccccc1", "bbbbbb1"),
    );
    const dst = new Y.Doc();
    const S = { doc: src, id: "srcnote1", title: "Prompts" };
    const D = { doc: dst, id: "dstnote1", title: "Backlog" };
    moveItems(S, D, itemsById(src, ["aaaaaa1"]));
    expect(afterOf(src, "bbbbbb1")).toBe("dstnote1:aaaaaa1");
    moveItems(S, D, itemsById(src, ["bbbbbb1"]));
    // b is with a again: bare; c points across
    expect(afterOf(dst, "bbbbbb1")).toBe("aaaaaa1");
    expect(afterOf(src, "cccccc1")).toBe("dstnote1:bbbbbb1");
    // the second batch from the same note, without a reason, joins the first list
    expect(
      (getContent(dst).toArray() as Y.XmlElement[]).filter(
        (k) => k.nodeName === "taskList",
      ),
    ).toHaveLength(1);
    // and moving c back: what it waits for is in the other note
    moveItems(S, D, itemsById(src, ["cccccc1"]));
    expect(afterOf(dst, "cccccc1")).toBe("bbbbbb1");
    // the source keeps a paragraph when it's emptied
    expect(getContent(src).length).toBe(1);
  });

  it("a moved item that waits for one staying behind points back to it", () => {
    const src = note(item("A", "aaaaaa1"), item("B", "bbbbbb1", "aaaaaa1"));
    const dst = new Y.Doc();
    moveItems(
      { doc: src, id: "srcnote1", title: "P" },
      { doc: dst, id: "dstnote1", title: "B" },
      itemsById(src, ["bbbbbb1"]),
    );
    expect(afterOf(dst, "bbbbbb1")).toBe("srcnote1:aaaaaa1");
  });
});
