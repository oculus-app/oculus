import { describe, expect, test } from "bun:test";
import { boxLimit, boxShape } from "@/components/harness/composer/box/boxShape";
import {
  codeIndent,
  codeNewLine,
  codeSegments,
  fencedBlocks,
  isBlankDraft,
  joinDrafts,
  readCode,
  typedFence,
  writeCode,
  type CodeEdit,
} from "@/lib/harness/codeDraft";
import { promptHistoryEntries } from "@/lib/harness/promptHistory";
import { busyPlaceholder, enterKey } from "@/lib/harness/sendMode";

describe("a code draft", () => {
  test.each(["", "x = 1", "\n", "def f():\n    return 1\n", "```\nnested\n```", "  indented\n\ttabbed"])(
    "round trips %j exactly",
    (code) => {
      expect(readCode(writeCode("python", code))).toEqual({ language: "python", code });
    },
  );

  test("only a whole fence is code", () => {
    expect(readCode("```py\nx\n```")?.language).toBe("py");
    for (const text of ["```", "```py", "Look:\n```\nx\n```", "```\nx\n```\nthen", "```\na\n```\n```\nb\n```", "~~~\nx\n~~~"])
      expect(readCode(text)).toBeNull();
  });

  test("an empty code box is blank", () => {
    expect(isBlankDraft(writeCode("python", ""))).toBe(true);
    expect(isBlankDraft(writeCode("", "  \n"))).toBe(true);
    expect(isBlankDraft(writeCode("", "x"))).toBe(false);
    expect(isBlankDraft(" \n")).toBe(true);
  });

  test("three backticks on a line of their own name the block they open", () => {
    expect(typedFence("```", "r")).toBe("r");
    expect(typedFence("``` py", "r")).toBe("py");
    expect(typedFence("```c++", "")).toBe("c++");
    expect(typedFence("use ```", "r")).toBeNull();
    expect(typedFence("``", "r")).toBeNull();
    expect(typedFence("```a b", "r")).toBeNull();
  });

  test("closed fences anywhere in a draft are blocks, by offset", () => {
    const text = "see\n```py\nx = 1\n```\nthen\n```\n```";
    const [one, two] = fencedBlocks(text);
    expect(text.slice(one.from, one.openTo)).toBe("```py");
    expect(one.info).toBe("py");
    expect(text.slice(one.infoFrom, one.openTo)).toBe("py");
    expect(text.slice(one.codeFrom, one.codeTo)).toBe("x = 1");
    expect(text.slice(one.closeFrom, one.to)).toBe("```");
    // No code line: the code is empty at the closing line.
    expect(two.codeFrom).toBe(two.codeTo);
    expect(text.slice(two.from, two.to)).toBe("```\n```");
    // An unclosed fence is no block, and a longer fence holds a shorter one.
    expect(fencedBlocks("```py\nx")).toEqual([]);
    expect(fencedBlocks("````\n```\n````").map((b) => b.info)).toEqual([""]);
  });

  test("handed-back words join a code box inside its code", () => {
    expect(joinDrafts("", writeCode("r", "x"))).toBe(writeCode("r", "x"));
    expect(joinDrafts("old", writeCode("r", ""))).toBe("old");
    expect(joinDrafts("one", "two")).toBe("one\n\ntwo");
    expect(joinDrafts(writeCode("r", "a"), "b")).toBe(writeCode("r", "a\nb"));
    expect(joinDrafts(writeCode("", "a"), writeCode("r", "b"))).toBe(writeCode("r", "a\nb"));
    expect(joinDrafts("note", writeCode("r", "b"))).toBe(`note\n\n${writeCode("r", "b")}`);
  });

  test("a message splits into its words and its code", () => {
    expect(codeSegments("Try:\n\n```py\n  x\n```\nDone ```inline```")).toEqual([
      { kind: "text", text: "Try:" },
      { kind: "code", language: "py", code: "  x" },
      { kind: "text", text: "Done ```inline```" },
    ]);
    expect(codeSegments("```\nnever closed")).toEqual([{ kind: "text", text: "```\nnever closed" }]);
  });
});

/** `value` after an edit, with `|` at each end of the selection. */
function applied(value: string, edit: CodeEdit) {
  const next = value.slice(0, edit.start) + edit.insert + value.slice(edit.end);
  const [a, b] = edit.select;
  return a === b ? `${next.slice(0, a)}|${next.slice(a)}` : `${next.slice(0, a)}|${next.slice(a, b)}|${next.slice(b)}`;
}

describe("the code box's keys", () => {
  test("Return keeps the line's indent", () => {
    expect(applied("def f():\n    x", codeNewLine("def f():\n    x", 14, 14))).toBe("def f():\n    x\n    |");
    expect(applied("ab", codeNewLine("ab", 1, 1))).toBe("a\n|b");
  });

  test("Tab indents at the caret, or every selected line", () => {
    expect(applied("ab", codeIndent("ab", 1, 1, false))).toBe("a    |b");
    expect(applied("a\nb\nc", codeIndent("a\nb\nc", 0, 3, false))).toBe("    |a\n    b|\nc");
    // A selection ending at a line's start leaves that line alone.
    expect(applied("a\nb", codeIndent("a\nb", 0, 2, false))).toBe("    |a\n|b");
  });

  test("Shift+Tab takes one indent off", () => {
    expect(applied("    a\n      b", codeIndent("    a\n      b", 4, 13, true))).toBe("|a\n  b|");
    expect(applied("a", codeIndent("a", 1, 1, true))).toBe("a|");
  });

  test("where Return adds a line, ⌘↩ sends and never flips", () => {
    const enter = (metaKey: boolean, shiftKey = false) => ({ key: "Enter", metaKey, shiftKey, ctrlKey: false });
    expect(enterKey(enter(false), false, true, true)).toBeNull();
    expect(enterKey(enter(true), false, true, true)).toBe("send");
    expect(enterKey(enter(true, true), false, true, true)).toBe("steer-oldest");
    expect(enterKey(enter(true), true, true, true)).toBe("hold");
    expect(enterKey(enter(false), true, true, true)).toBeNull();
    expect(enterKey(enter(true), false, true)).toBe("flip");
  });

  test("the busy hint names only the send such a box has", () => {
    const hint = busyPlaceholder({ approval: null, plain: { kind: "queue" }, steer: "native", lines: true, mac: true });
    expect(hint).toBe("Working… ⌘↵ to queue");
  });

  test("history recalls neither code messages nor written answers", () => {
    const row = (id: number, content: string) => ({ id, kind: "user", content });
    const rows = [row(1, "hello"), row(2, writeCode("py", "x")), row(3, "Answer to q1: written\nHow sure: 5\nIt is 3.")];
    expect(promptHistoryEntries(rows).map((e) => e.prompt)).toEqual(["hello"]);
  });
});

const flow = (change: object = {}) => ({
  written: true,
  open: true,
  locked: null,
  tab: null,
  answering: true,
  question: { parts: [] as string[] },
  ...change,
});

describe("what the tutoring box shows", () => {
  test("Chat mode is sized like a tutoring box; other surfaces keep the plain box", () => {
    expect(boxShape({ docks: true, tutoring: false, flow: null })).toEqual({
      sized: true,
      rich: false,
      asking: false,
      writing: false,
      lines: false,
    });
    expect(boxShape({ docks: false, tutoring: true, flow: flow() })).toMatchObject({ sized: false, rich: false });
  });

  test("a written question's Answer tab holds its boxes, and Ask the plain one", () => {
    expect(boxShape({ docks: true, tutoring: true, flow: flow() })).toMatchObject({ writing: true, asking: false, lines: false });
    expect(boxShape({ docks: true, tutoring: true, flow: flow({ tab: "ask", answering: false }) })).toMatchObject({
      rich: true,
      asking: true,
      writing: false,
      lines: false,
    });
  });

  test("locked or closed, the plain box is back", () => {
    for (const change of [{ locked: "Waiting for the tutor", answering: false }, { open: false, answering: false }])
      expect(boxShape({ docks: true, tutoring: true, flow: flow(change) })).toMatchObject({ asking: false, writing: false });
  });

  test("a multi-part answer sends with ⌘↩; code does wherever the caret is in it", () => {
    const shape = (change: object) => boxShape({ docks: true, tutoring: true, flow: flow(change) }).lines;
    expect(shape({ question: { parts: ["a", "b"] } })).toBe(true);
    expect(shape({})).toBe(false);
  });

  test("a question asked in Chat mode still gets the answer box", () => {
    expect(boxShape({ docks: true, tutoring: false, flow: flow() }).writing).toBe(true);
  });

  test("the box takes half the pane, and less where the pane is short", () => {
    expect(boxLimit(900, 200)).toBe(450);
    expect(boxLimit(600, 400)).toBe(136);
    expect(boxLimit(500, 480)).toBe(72);
    expect(boxLimit(100, 90)).toBe(50);
  });
});
