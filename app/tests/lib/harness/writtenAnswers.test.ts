import { describe, expect, test } from "bun:test";
import { writeCode } from "@/lib/harness/codeDraft";
import {
  answerMessage,
  parseAnswer,
  tabForTyping,
  writtenBody,
  writtenDrafts,
  writtenSections,
  headedParts,
} from "@/lib/harness/tutorAnswers";
import { blockKey, foldTutor, parseMarks, parseQuestion, parseResult, type CardView, type TutorFold } from "@/lib/harness/tutorCards";
import type { HarnessItem, HarnessRun } from "@/lib/harness/types";
import { hasDraft } from "@/stores/chat/draftStore";

describe("a written answer's layout", () => {
  const code = writeCode("python", "def f():\n    return 1");

  test("one box goes as typed, keeping a first line's indent", () => {
    expect(writtenBody([], ["\n\n  3 times 4\nis 12  \n"])).toBe("  3 times 4\nis 12");
    expect(writtenBody([], [code])).toBe(code);
    expect(writtenBody([], [writeCode("python", "")])).toBe("");
    expect(writtenBody([], [])).toBe("");
  });

  test("each part goes under its name, a blank one as the name alone", () => {
    const body = writtenBody(["a", "b", "c"], ["It converges.", "", code]);
    expect(body).toBe(`Part (a):\nIt converges.\n\nPart (b):\n\nPart (c):\n${code}`);
    expect(writtenSections(body)).toEqual([
      { part: "a", body: "It converges." },
      { part: "b", body: "" },
      { part: "c", body: code },
    ]);
    expect(writtenDrafts(body, ["a", "b", "c"])).toEqual(["It converges.", "", code]);
    expect(headedParts(body)).toEqual(["a", "b", "c"]);
  });

  test("parts all blank are no answer", () => {
    expect(writtenBody(["a", "b"], ["  ", writeCode("", "")])).toBe("");
  });

  test("a part line inside code or out of order is the student's words", () => {
    const inside = writeCode("", "Part (b):");
    const body = writtenBody(["a", "b"], [inside, "As in\nPart (a):\nabove"]);
    expect(writtenDrafts(body, ["a", "b"])).toEqual([inside, "As in\nPart (a):\nabove"]);
  });

  test("words with no heading are one box", () => {
    expect(writtenSections("just this")).toEqual([{ part: null, body: "just this" }]);
    expect(writtenDrafts("just this", [])).toEqual(["just this"]);
    expect(writtenDrafts("just this", ["a", "b"])).toEqual(["just this", ""]);
  });

  test("the message round trips", () => {
    const thinking = writtenBody(["a", "b"], ["~~~\nnot a block", code]);
    const message = answerMessage({ id: "q4", said: { kind: "written" }, sure: 60, thinking });
    expect(message.startsWith("Answer to q4: written\nHow sure: 60\nPart (a):\n")).toBe(true);
    expect(parseAnswer(message)).toEqual({ id: "q4", said: { kind: "written" }, sure: 60, thinking });
  });

  test("typing in the plain box keeps it on screen", () => {
    expect(tabForTyping({ locked: null, tab: null }, "why?")).toBe("ask");
    expect(tabForTyping({ locked: "Waiting for the tutor", tab: "answer" }, "wait")).toBe("ask");
    expect(tabForTyping({ locked: null, tab: "answer" }, "x")).toBeNull();
    expect(tabForTyping({ locked: null, tab: "ask" }, "x")).toBeNull();
    expect(tabForTyping({ locked: null, tab: null }, " \n")).toBeNull();
  });

  test("an empty code box is no draft", () => {
    expect(hasDraft({ drafts: { k: writeCode("r", "") }, pastes: {}, shelves: {} }, "k")).toBe(false);
  });
});

describe("written blocks", () => {
  test("a written question keeps its lists and needs no options", () => {
    const q = parseQuestion("id: q2\nkind: check\ntype: short\n---\nGiven:\n\n- one\n- two\n\nWhy?");
    expect(q).toMatchObject({ type: "short", options: [], parts: [], language: "" });
    expect(q?.stem).toContain("- two");
  });

  test("parts and language are read, and neither can spoil a question", () => {
    const head = (extra: string, type: string) => parseQuestion(`id: q2\nkind: check\ntype: ${type}\n${extra}\n---\nDo it.`);
    expect(head("parts: a, b, c", "multipart")?.parts).toEqual(["a", "b", "c"]);
    expect(head("parts: (A), (B)", "multipart")?.parts).toEqual(["a", "b"]);
    expect(head("parts: first, second", "multipart")?.parts).toEqual([]);
    expect(head("parts: b, a", "multipart")?.parts).toEqual([]);
    expect(head("language: python", "code")?.language).toBe("python");
    expect(head("language: a b", "code")?.language).toBe("");
    expect(head("language: python", "short")?.language).toBe("");
  });

  test("marks are one score or a score a part", () => {
    expect(parseMarks("2/3")).toEqual({ got: 2, of: 3, parts: [] });
    expect(parseMarks("a 1.5/2, (b) 0/2")).toEqual({
      got: 1.5,
      of: 4,
      parts: [
        { part: "a", got: 1.5, of: 2 },
        { part: "b", got: 0, of: 2 },
      ],
    });
    for (const bad of [undefined, "none", "3/2", "0/0", "two of three", "a 1/1, b"]) expect(parseMarks(bad)).toBeNull();
  });

  test("a written result ignores pick and correct and survives bad marks", () => {
    const source = "id: q2\nverdict: partly\npick: none\ncorrect: 0.5\nmarks: some\n---\nIt is a half.";
    expect(parseResult(source)).toBeNull();
    expect(parseResult(source, true)).toMatchObject({ verdict: "partly", pick: null, correct: null, marks: null });
  });
});

const ask = (kind: string, type = "short") => `~~~tutor-question\nid: q2\nkind: ${kind}\ntype: ${type}\n---\nWhy?\n~~~`;
const grade = (verdict: string, extra = "", body = "The tutor's copy.") =>
  `~~~tutor-result\nid: q2\nverdict: ${verdict}\nsure: 40\n${extra}\n---\n${body}\n~~~`;

const row = (id: number, kind: HarnessItem["kind"], content: string, run: number): HarnessItem => ({
  id,
  thread_id: 1,
  kind,
  ref_id: null,
  content,
  meta: null,
  created_at: "2026-11-28 10:00:00",
  run_id: run,
});
const completed = (id: number): HarnessRun => ({ id, status: "completed", delivery: "delivered", answer_item_id: null, started_ms: 0, ended_ms: null });

function card(fold: TutorFold, id: number): CardView {
  const drawn = fold.blocks.get(blockKey(id, 0));
  if (drawn?.draw !== "card") throw new Error(`row ${id} draws ${drawn?.draw}`);
  return drawn.card;
}

describe("written answers in a thread", () => {
  const body = writtenBody([], [writeCode("python", "  x = 1")]);
  const answer = row(2, "user", answerMessage({ id: "q2", said: { kind: "written" }, sure: 80, thinking: body }), 2);

  test("the card shows the student's own words over the tutor's copy", () => {
    const fold = foldTutor([row(1, "assistant", ask("check"), 1), answer, row(3, "assistant", grade("correct", "marks: 3/3"), 2)]);
    expect(card(fold, 3).result).toEqual({
      verdict: "correct",
      pick: null,
      sure: 80,
      marks: { got: 3, of: 3, parts: [] },
      thinking: body,
      asTyped: true,
    });
    expect(fold.open).toBeNull();
  });

  test("a picture sent with an answer stays last, after its pasted text", () => {
    const thinking = `${body}\n\n<pasted_text>\nlog\n</pasted_text>\n\n\`./attachments/a.png\``;
    const sent = row(2, "user", answerMessage({ id: "q2", said: { kind: "written" }, sure: 80, thinking }), 2);
    const fold = foldTutor([row(1, "assistant", ask("check"), 1), sent, row(3, "assistant", grade("correct"), 2)]);
    expect(card(fold, 3).result?.thinking).toBe(`${body}\n\n\`\`\`\`\nlog\n\`\`\`\`\n\n\`./attachments/a.png\``);
  });

  test("a typed answer shows the result's copy", () => {
    const fold = foldTutor([row(1, "assistant", ask("check"), 1), row(2, "user", "it is 1", 2), row(3, "assistant", grade("correct"), 2)]);
    expect(card(fold, 3).result).toMatchObject({ thinking: "The tutor's copy.", asTyped: false });
  });

  test("a completed answer closes a Learn question the tutor forgot to grade", () => {
    const fold = foldTutor([row(1, "assistant", ask("check"), 1), answer], { 2: completed(2) });
    expect(fold.open).toBeNull();
  });

  test("a practice problem stays open on partly, and closes once partly solves it", () => {
    const problem = row(1, "assistant", ask("practice"), 1);
    const open = foldTutor([problem, answer, row(3, "assistant", grade("partly"), 2)]);
    expect(open.open?.id).toBe("q2");
    expect(card(open, 3).why).toEqual({ state: "locked", until: "practice" });
    expect(foldTutor([problem, answer, row(3, "assistant", grade("partly", "solved: yes"), 2)]).open).toBeNull();
  });

  test("a question rewritten as another type is a new one", () => {
    const fold = foldTutor([row(1, "assistant", ask("check"), 1), row(3, "assistant", ask("check", "numeric"), 3)]);
    expect(fold.open?.since).toBe("3:0");
  });
});
