import { describe, expect, test } from "bun:test";
import {
  captureSelection,
  pointInRects,
  rangeKind,
  selectionKind,
  type ElementLike,
  type NodeLike,
} from "@/lib/translate/scope";

function el(tag: string, parent: NodeLike | null, attrs: string[] = [], classes: string[] = []): ElementLike {
  return {
    nodeType: 1,
    parentNode: parent,
    tagName: tag.toUpperCase(),
    hasAttribute: (name) => attrs.includes(name),
    classList: { contains: (c) => classes.includes(c) },
  };
}
const text = (parent: NodeLike): NodeLike => ({ nodeType: 3, parentNode: parent });

describe("which selections translate", () => {
  test("text in a data-selectable block is prose", () => {
    const page = el("main", null);
    const message = el("div", page, ["data-selectable"]);
    const p = el("p", message);
    expect(selectionKind(text(p))).toBe("prose");
    expect(selectionKind(message)).toBe("prose");
  });

  test("app chrome never translates", () => {
    const page = el("main", null);
    const button = el("button", el("div", page));
    expect(selectionKind(text(button))).toBeNull();
    expect(selectionKind(null)).toBeNull();
  });

  test("a block marked data-selectable inside chrome still counts", () => {
    const page = el("main", null);
    const row = el("div", page);
    const error = el("p", row, ["data-selectable"]);
    expect(selectionKind(text(error))).toBe("prose");
  });
});

describe("code against prose", () => {
  test("CodeText, a fence and an editor are code", () => {
    const root = el("div", null);
    const codeText = el("pre", root, ["data-selectable"]);
    expect(selectionKind(text(codeText))).toBe("code");

    const message = el("div", root, ["data-selectable"]);
    const fence = el("span", message, ["data-code-block"]);
    expect(selectionKind(text(el("code", fence)))).toBe("code");
    const bare = el("pre", message);
    expect(selectionKind(text(el("code", bare)))).toBe("code");

    const host = el("div", root, ["data-selectable"]);
    const editor = el("div", host, [], ["cm-editor"]);
    expect(selectionKind(text(el("div", editor, [], ["cm-line"])))).toBe("code");
  });

  test("inline code in a sentence is prose", () => {
    const message = el("div", null, ["data-selectable"]);
    const inline = el("code", el("p", message));
    expect(selectionKind(text(inline))).toBe("prose");
  });

  test("a selection from prose into code is prose; code to code is code", () => {
    const message = el("div", null, ["data-selectable"]);
    const prose = text(el("p", message));
    const one = text(el("code", el("pre", message)));
    const two = text(el("code", el("pre", message)));
    expect(rangeKind(prose, one)).toBe("prose");
    expect(rangeKind(one, two)).toBe("code");
  });

  test("a selection that leaves content translates nothing", () => {
    const message = el("div", null, ["data-selectable"]);
    const chrome = text(el("h1", null));
    expect(rangeKind(text(el("p", message)), chrome)).toBeNull();
    expect(rangeKind(chrome, chrome)).toBeNull();
  });
});

describe("a right-click on the selection", () => {
  const rects = [{ left: 10, right: 100, top: 20, bottom: 34 }];
  test("lands on its text, with a pixel or two of slack", () => {
    expect(pointInRects(50, 27, rects)).toBe(true);
    expect(pointInRects(101, 35, rects)).toBe(true);
    expect(pointInRects(120, 27, rects)).toBe(false);
    expect(pointInRects(50, 60, rects)).toBe(false);
    expect(pointInRects(50, 27, [])).toBe(false);
  });

  test("an empty or missing selection is not captured", () => {
    expect(captureSelection(null, 0, 0)).toBeNull();
    const collapsed = { isCollapsed: true, rangeCount: 1 } as Selection;
    expect(captureSelection(collapsed, 0, 0)).toBeNull();
    const blank = { isCollapsed: false, rangeCount: 1, toString: () => "  \n" } as unknown as Selection;
    expect(captureSelection(blank, 0, 0)).toBeNull();
  });

  test("a selection is captured with its text, kind and last line", () => {
    const message = el("div", null, ["data-selectable"]);
    const node = text(el("p", message));
    const lines = [
      { left: 10, right: 100, top: 20, bottom: 34 },
      { left: 10, right: 60, top: 34, bottom: 48 },
    ];
    const selection = {
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "  hello world ",
      getRangeAt: () => ({ startContainer: node, endContainer: node, getClientRects: () => lines }),
    } as unknown as Selection;
    expect(captureSelection(selection, 30, 40)).toEqual({ text: "hello world", kind: "prose", rect: lines[1] });
    expect(captureSelection(selection, 300, 40)).toBeNull();
  });
});
