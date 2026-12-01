import { describe, expect, test } from "bun:test";
import { boxLimit, boxShape } from "@/components/harness/composer/box/boxShape";
import {
  asCode,
  asText,
  backtickSwitch,
  codeIndent,
  codeNewLine,
  codeSegments,
  isBlankDraft,
  joinDrafts,
  readCode,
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

  test("the switch loses nothing either way", () => {
    const text = "  first\nsecond\n";
    expect(asText(asCode(text, "r"))).toBe(text);
    expect(asCode(writeCode("r", "x"), "python")).toBe(writeCode("r", "x"));
    expect(asText("plain")).toBe("plain");
  });

  test("three backticks and Return open a code box, only in a box holding nothing else", () => {
    expect(backtickSwitch("```", "r")).toBe(writeCode("r", ""));
    expect(backtickSwitch("``` py", "r")).toBe(writeCode("py", ""));
    expect(backtickSwitch("use ```", "r")).toBeNull();
    expect(backtickSwitch("``", "r")).toBeNull();
    expect(backtickSwitch("```a b", "r")).toBeNull();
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
  drafts: [] as string[],
  question: { parts: [] as string[] },
  ...change,
});

describe("what the tutoring box shows", () => {
  const code = writeCode("py", "x");

  test("Chat mode is sized like a tutoring box but takes no code; other surfaces keep the plain box", () => {
    expect(boxShape({ docks: true, tutoring: false, flow: null, draft: code })).toEqual({
      sized: true,
      rich: false,
      bar: false,
      writing: false,
      code: null,
      lines: false,
    });
    expect(boxShape({ docks: false, tutoring: true, flow: flow(), draft: code })).toMatchObject({ sized: false, rich: false });
  });

  test("a tutoring chat takes code in the plain box", () => {
    const shape = boxShape({ docks: true, tutoring: true, flow: null, draft: code });
    expect(shape).toMatchObject({ rich: true, bar: true, writing: false, lines: true, code: { language: "py", code: "x" } });
    expect(boxShape({ docks: true, tutoring: true, flow: null, draft: "words" }).lines).toBe(false);
  });

  test("a written question's Answer tab holds its boxes, and Ask the plain one", () => {
    expect(boxShape({ docks: true, tutoring: true, flow: flow(), draft: code })).toMatchObject({ writing: true, lines: false, code: null });
    expect(boxShape({ docks: true, tutoring: true, flow: flow({ tab: "ask", answering: false }), draft: code })).toMatchObject({
      rich: true,
      bar: false,
      writing: false,
      code: null,
      lines: false,
    });
  });

  test("locked or closed, the plain box is back", () => {
    for (const change of [{ locked: "Waiting for the tutor", answering: false }, { open: false, answering: false }])
      expect(boxShape({ docks: true, tutoring: true, flow: flow(change), draft: "" })).toMatchObject({ bar: true, writing: false });
  });

  test("multi-part and code answers send with ⌘↩", () => {
    const shape = (change: object) => boxShape({ docks: true, tutoring: true, flow: flow(change), draft: "" }).lines;
    expect(shape({ question: { parts: ["a", "b"] } })).toBe(true);
    expect(shape({ drafts: [code] })).toBe(true);
    expect(shape({ drafts: ["3"] })).toBe(false);
  });

  test("a question asked in Chat mode still gets the answer box", () => {
    expect(boxShape({ docks: true, tutoring: false, flow: flow(), draft: "" }).writing).toBe(true);
  });

  test("the box takes half the pane, and less where the pane is short", () => {
    expect(boxLimit(900, 200)).toBe(450);
    expect(boxLimit(600, 400)).toBe(136);
    expect(boxLimit(500, 480)).toBe(72);
    expect(boxLimit(100, 90)).toBe(50);
  });
});
