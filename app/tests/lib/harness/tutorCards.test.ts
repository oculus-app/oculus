import { describe, expect, test } from "bun:test";
import { flattenPreview } from "@/lib/harness/reads";
import {
  blockKey,
  closedTutorBlocks,
  EMPTY_TUTOR_FOLD,
  foldTutor,
  parseQuestion,
  parseResult,
  stripTutorBlocks,
  tutorFences,
  waitsOnReply,
  withoutCard,
  type CardView,
  type TutorFold,
} from "@/lib/harness/tutorCards";
import type { HarnessItem, HarnessRun } from "@/lib/harness/types";

const block = (name: string, header: string[], body?: string) =>
  [`~~~tutor-${name}`, ...header, ...(body == null ? [] : ["---", body]), "~~~"].join("\n");

const ask = (id: string, kind = "check", stem = "What is $\\lim c_n$?") =>
  block("question", [`id: ${id}`, `kind: ${kind}`, "type: choice"], `${stem}\n\n- Nothing\n- It is 0\n- It is 3`);

const grade = (id: string, verdict: string, extra: string[] = ["pick: 1", "sure: 70"], thinking = "My reason.") =>
  block("result", [`id: ${id}`, `verdict: ${verdict}`, ...extra], thinking);

const why = (id: string, body = "- Nothing: no.\n- It is 0: no.\n- It is 3: yes.") => block("why", [`id: ${id}`], body);

function reply(id: number, content: string, run: number | null = id): HarnessItem {
  return {
    id,
    thread_id: 1,
    kind: "assistant",
    ref_id: null,
    content,
    meta: null,
    created_at: "2026-11-27 10:00:00",
    run_id: run,
  };
}

const say = (...parts: string[]) => ["> Learn · step 1 of 3 · check", ...parts, "What comes to your mind?"].join("\n\n");

/** The card a block draws, or what it draws instead. */
function at(fold: TutorFold, row: number, index = 0): CardView {
  const drawn = fold.blocks.get(blockKey(row, index));
  if (drawn?.draw !== "card") throw new Error(`block ${row}:${index} draws ${drawn?.draw ?? "nothing known"}`);
  return drawn.card;
}
const draws = (fold: TutorFold, row: number, index = 0) => fold.blocks.get(blockKey(row, index))?.draw;

describe("reading the blocks", () => {
  test("a question keeps its code sample and splits off the options", () => {
    const body = "What does this print?\n\n```python\n- not = 'an option'\nprint(1)\n```\n\n- `2`\n- `3`\n- `1`";
    const q = parseQuestion(`id: q1\nkind: check\ntype: choice\n---\n${body}`);
    expect(q?.options).toEqual(["`2`", "`3`", "`1`"]);
    expect(q?.stem).toContain("print(1)");
  });

  test("a list in the stem stays in the stem", () => {
    const q = parseQuestion("id: q1\nkind: check\ntype: choice\n---\nGiven:\n\n- one\n- two\n\n- A\n- B");
    expect(q?.options).toEqual(["A", "B"]);
    expect(q?.stem).toContain("- two");
  });

  test("options spaced apart or wrapped are still read", () => {
    const q = parseQuestion("id: q1\nkind: check\ntype: choice\n---\nWhich?\n\n- first\n  half\n\n- second");
    expect(q?.options).toEqual(["first half", "second"]);
  });

  test("fields the app does not know are ignored", () => {
    const q = parseQuestion("id: q1\nkind: check\ntype: choice\nmarks: 3\n---\nWhich?\n- A\n- B");
    expect(q?.id).toBe("q1");
  });

  test.each([
    ["no id", "kind: check\ntype: choice\n---\nWhich?\n- A\n- B"],
    ["an unknown kind", "id: q1\nkind: quiz\ntype: choice\n---\nWhich?\n- A\n- B"],
    ["an unknown type", "id: q1\nkind: check\ntype: essay\n---\nWhich?\n- A\n- B"],
    ["one option", "id: q1\nkind: check\ntype: choice\n---\nWhich?\n- A"],
    ["no question", "id: q1\nkind: check\ntype: choice\n---\n- A\n- B"],
    ["options ending in code", "id: q1\nkind: check\ntype: choice\n---\nWhich?\n- A\n- B\n\n```\n- C\n```"],
  ])("a question with %s is not a question", (_, source) => {
    expect(parseQuestion(source)).toBeNull();
  });

  test("a result takes none, a percent sign and an empty body", () => {
    expect(parseResult("id: q1\nverdict: unknown\npick: none\nsure: none\ncorrect: 2\n---\nnone")).toEqual({
      id: "q1",
      verdict: "unknown",
      pick: null,
      sure: null,
      correct: 2,
      solved: false,
      marks: null,
      thinking: "",
    });
    expect(parseResult("id: q1\nverdict: correct\npick: 2\nsure: 70%")?.sure).toBe(70);
  });

  test("a second --- under the thinking is dropped, a written answer's is kept", () => {
    const result = "id: q1\nverdict: correct\npick: 1\n---\n";
    expect(parseResult(`${result}It walks left.\n---`)?.thinking).toBe("It walks left.");
    expect(parseResult(`${result}---`)?.thinking).toBe("");
    expect(parseResult(`${result}Before\n---\nafter`)?.thinking).toBe("Before\n---\nafter");
    expect(parseResult(`${result}It walks left.\n---`, true)?.thinking).toBe("It walks left.\n---");
  });

  test("a result with an unreadable pick or verdict is not a result", () => {
    expect(parseResult("id: q1\nverdict: correct\npick: B")).toBeNull();
    expect(parseResult("id: q1\nverdict: right\npick: 1")).toBeNull();
  });

  test("a fence is closed only by its own marks", () => {
    expect(tutorFences("~~~tutor-why\nid: q1\n```\ncode\n```")[0].closed).toBe(false);
    expect(tutorFences("~~~tutor-why\nid: q1\n~~~")[0].closed).toBe(true);
    expect(tutorFences("````md\n~~~tutor-why\n~~~\n````")).toEqual([]);
  });
});

describe("folding a thread", () => {
  test("a thread with no blocks has no cards", () => {
    expect(foldTutor([reply(1, "Plain tutor talk about a tutor-question.")])).toBe(EMPTY_TUTOR_FOLD);
  });

  test("an unanswered question draws open and is the open one", () => {
    const fold = foldTutor([reply(1, say(ask("q1")))]);
    expect(at(fold, 1).result).toBeNull();
    expect(fold.open?.id).toBe("q1");
    expect([...fold.rows]).toEqual([1]);
  });

  test("a result takes the card to the graded reply", () => {
    const fold = foldTutor([reply(1, say(ask("q1"))), reply(2, say(grade("q1", "incorrect", ["pick: 1", "sure: 70", "correct: 3"]), why("q1"), ask("q2")))]);
    expect(draws(fold, 1)).toBe("none");
    const card = at(fold, 2, 0);
    expect(card.correct).toBe(3);
    expect(card.result).toEqual({ verdict: "incorrect", pick: 1, sure: 70, marks: null, thinking: "My reason.", asTyped: false });
    expect(card.why).toMatchObject({ state: "open" });
    expect(draws(fold, 2, 1)).toBe("none");
    expect(fold.open?.id).toBe("q2");
    expect(fold.rows.has(1)).toBe(false);
  });

  test("a correct result with no key ticks the pick", () => {
    const fold = foldTutor([reply(1, ask("q1")), reply(2, grade("q1", "correct", ["pick: 2"]))]);
    expect(at(fold, 2).correct).toBe(2);
    expect(at(fold, 2).why).toBeNull();
  });

  test("a probe's explanation is locked until the plan reply sends it", () => {
    const rows = [reply(1, ask("q1", "probe")), reply(2, say(grade("q1", "unknown", ["pick: none", "correct: 3"]), ask("q2", "probe")))];
    expect(at(foldTutor(rows), 2).why).toEqual({ state: "locked", until: "probe" });
    const planned = foldTutor([...rows, reply(3, why("q1"))]);
    expect(at(planned, 2).why).toMatchObject({ state: "open" });
    expect(draws(planned, 3)).toBe("none");
  });

  test("each practice attempt gets a card, and none shows the key while open", () => {
    const rows = [
      reply(1, say(ask("q1", "practice"))),
      // Both the key and the explanation arrive early; neither may show.
      reply(2, say(grade("q1", "incorrect", ["pick: 1", "correct: 3"]), why("q1"))),
    ];
    const open = foldTutor(rows);
    expect(at(open, 1).result).toBeNull();
    expect(at(open, 2).correct).toBeNull();
    expect(at(open, 2).why).toEqual({ state: "locked", until: "practice" });
    expect(open.open?.id).toBe("q1");

    const solved = foldTutor([...rows, reply(3, say(grade("q1", "correct", ["pick: 3", "correct: 3"]), why("q1")))]);
    expect(draws(solved, 1)).toBe("none");
    for (const row of [2, 3]) {
      expect(at(solved, row).correct).toBe(3);
      expect(at(solved, row).why).toMatchObject({ state: "open" });
    }
    expect(at(solved, 2).result?.verdict).toBe("incorrect");
    expect(solved.open).toBeNull();
  });

  test("a shown practice solution settles the earlier attempts", () => {
    const fold = foldTutor([
      reply(1, ask("q1", "practice")),
      reply(2, grade("q1", "incorrect", ["pick: 1"])),
      reply(3, [grade("q1", "shown", ["pick: none", "correct: 2"]), why("q1")].join("\n\n")),
    ]);
    expect(at(fold, 2).correct).toBe(2);
    expect(at(fold, 3).result?.verdict).toBe("shown");
  });

  test("a partly correct practice answer ends the problem only when it says solved", () => {
    const rows = [
      reply(1, ask("q1", "practice")),
      reply(2, [grade("q1", "partly", ["pick: 3", "correct: 3"]), why("q1")].join("\n\n")),
    ];
    expect(foldTutor(rows).open?.id).toBe("q1");
    expect(at(foldTutor(rows), 2).correct).toBeNull();
    expect(at(foldTutor(rows), 2).why).toEqual({ state: "locked", until: "practice" });

    const solved = foldTutor([...rows, reply(3, grade("q1", "partly", ["pick: 3", "correct: 3", "solved: yes"]))]);
    expect(solved.open).toBeNull();
    expect(draws(solved, 1)).toBe("none");
    for (const row of [2, 3]) {
      expect(at(solved, row).correct).toBe(3);
      expect(at(solved, row).why).toMatchObject({ state: "open" });
    }
  });

  test("solved on a wrong practice answer opens nothing", () => {
    const fold = foldTutor([
      reply(1, ask("q1", "practice")),
      reply(2, [grade("q1", "incorrect", ["pick: 1", "correct: 3", "solved: yes"]), why("q1")].join("\n\n")),
    ]);
    expect(fold.open?.id).toBe("q1");
    expect(at(fold, 2).correct).toBeNull();
    expect(at(fold, 2).why).toEqual({ state: "locked", until: "practice" });
  });

  test("a withdrawn question closes with no key and no explanation", () => {
    const fold = foldTutor([
      reply(1, ask("q1", "practice")),
      reply(2, grade("q1", "incorrect", ["pick: 1"])),
      reply(3, grade("q1", "withdrawn", ["pick: none", "correct: 2"])),
    ]);
    expect(fold.open).toBeNull();
    expect(draws(fold, 1)).toBe("none");
    for (const row of [2, 3]) {
      expect(at(fold, row).correct).toBeNull();
      expect(at(fold, row).why).toBeNull();
    }
  });

  test("a newer question replaces an older open one, whose card stays", () => {
    const fold = foldTutor([reply(1, ask("q1")), reply(2, ask("q2", "check", "Another?"))]);
    expect(fold.open?.id).toBe("q2");
    expect(at(fold, 1).result).toBeNull();
  });

  test("a reply written twice around a tool call draws one card", () => {
    const text = [grade("q1", "correct", ["pick: 3", "correct: 3"]), why("q1"), ask("q2")].join("\n\n");
    const fold = foldTutor([reply(1, ask("q1")), reply(2, text, 7), reply(3, text, 7)]);
    expect(draws(fold, 2, 0)).toBe("none");
    expect(draws(fold, 2, 2)).toBe("none");
    expect(at(fold, 3, 0).result?.verdict).toBe("correct");
    expect(at(fold, 3, 2).result).toBeNull();
    expect([...fold.rows]).toEqual([3]);
  });

  test("a rewrite in the same run wins even when its words differ", () => {
    const fold = foldTutor([reply(1, ask("q1", "check", "Draft?"), 7), reply(2, ask("q1", "check", "Final?"), 7)]);
    expect(draws(fold, 1)).toBe("none");
    expect(at(fold, 2).question.stem).toBe("Final?");
  });

  test("a reused id starts a new card and leaves the old one alone", () => {
    const fold = foldTutor([
      reply(1, ask("q1")),
      reply(2, grade("q1", "correct", ["pick: 3", "correct: 3"])),
      reply(3, ask("q1", "check", "A new session's question?")),
      reply(4, grade("q1", "incorrect", ["pick: 1", "correct: 2"])),
    ]);
    expect(at(fold, 2).correct).toBe(3);
    expect(at(fold, 2).question.stem).toContain("lim");
    expect(at(fold, 4).correct).toBe(2);
    expect(at(fold, 4).question.stem).toBe("A new session's question?");
  });

  test("a second result in a later reply replaces a check's result", () => {
    const fold = foldTutor([
      reply(1, ask("q1")),
      reply(2, grade("q1", "incorrect", ["pick: 1", "correct: 3"])),
      reply(3, grade("q1", "correct", ["pick: 3", "correct: 3"])),
    ]);
    expect(draws(fold, 2)).toBe("none");
    expect(at(fold, 3).result?.verdict).toBe("correct");
  });

  test("a rewind that removes the result reopens the question", () => {
    const rows = [reply(1, ask("q1")), reply(2, grade("q1", "correct", ["pick: 3"]))];
    expect(draws(foldTutor(rows), 1)).toBe("none");
    expect(at(foldTutor(rows.slice(0, 1)), 1).result).toBeNull();
  });

  test("a bad block, or one with no question, stays as text", () => {
    const fold = foldTutor([
      reply(1, [block("question", ["id: q1"], "Broken"), grade("q9", "correct"), why("q9")].join("\n\n")),
      reply(2, ask("q2")),
      reply(3, grade("q2", "correct", ["pick: 7"])),
      reply(4, "~~~tutor-question\nid: q3\n"),
    ]);
    for (const [row, index] of [[1, 0], [1, 1], [1, 2], [3, 0], [4, 0]]) expect(draws(fold, row, index)).toBe("source");
    expect(at(fold, 2).result).toBeNull();
  });

  test("the student's own message is never read", () => {
    const fold = foldTutor([{ ...reply(1, ask("q1")), kind: "user" }]);
    expect(fold).toBe(EMPTY_TUTOR_FOLD);
  });

  test("a superseded attempt's blocks are not part of the cards", () => {
    const steer = { ...reply(2, "No, the other topic", 5), kind: "steer", attempt_id: 1 } as HarnessItem;
    const runs = { 5: { id: 5, active_attempt_id: 2 } as HarnessRun };
    const fold = foldTutor(
      [{ ...reply(1, ask("q1"), 5), attempt_id: 1 }, steer, { ...reply(3, ask("q2"), 5), attempt_id: 2 }],
      runs,
    );
    expect(draws(fold, 1)).toBeUndefined();
    expect(fold.open?.id).toBe("q2");
  });
});

describe("the other readers of a reply", () => {
  test("streamed blocks are read once closed, keeping their indices", () => {
    const text = `${ask("q1")}\n\nWords.\n\n~~~tutor-why\nid: q1`;
    const closed = closedTutorBlocks(text);
    expect(tutorFences(closed).map((f) => f.name)).toEqual(["question"]);
    expect(closedTutorBlocks("~~~tutor-question\nid: q1")).toBe("");
    expect(at(foldTutor([reply(-1, closed)]), -1).question.id).toBe("q1");
  });

  test("a closed block holding a shorter fence keeps it inside", () => {
    const why = "id: q1\n---\nWritten as\n~~~~\nx = 1\n~~~~";
    const closed = closedTutorBlocks(`~~~~~tutor-why\n${why}\n~~~~~\n\n~~~tutor-question\nid: q2`);
    expect(tutorFences(closed).map((f) => [f.name, f.source, f.closed])).toEqual([["why", why, true]]);
  });

  test("a preview shows the prose and none of the blocks", () => {
    const text = say(grade("q1", "incorrect"), ask("q2"));
    expect(stripTutorBlocks(text)).not.toContain("verdict");
    const line = flattenPreview(text);
    expect(line).toContain("What comes to your mind?");
    expect(line).not.toMatch(/tutor-|verdict|id: q/);
  });
});

function sent(id: number, content: string, run: number | null = id, kind: HarnessItem["kind"] = "user"): HarnessItem {
  return { ...reply(id, content, run), kind };
}

const ran = (id: number, status: HarnessRun["status"]): HarnessRun => ({
  id,
  status,
  delivery: "delivered",
  answer_item_id: null,
  started_ms: 0,
  ended_ms: null,
});

describe("answer messages", () => {
  const answered = 'Answer to q1: option 2, "It is 0"\nHow sure: 85\nExactly my words.';
  const open = reply(1, say(ask("q1")));

  test("the open question says where it was first asked and by which run", () => {
    const fold = foldTutor([open, reply(3, say(ask("q1")), 3)]);
    expect(fold.open).toMatchObject({ id: "q1", row: 3, key: "3:0", since: "1:0", run: 3 });
  });

  test("a graded card shows what was sent, over the tutor's copy", () => {
    const fold = foldTutor([open, sent(2, answered, 2), reply(3, say(grade("q1", "incorrect", ["pick: 1", "sure: 70"], "Loose.")), 2)]);
    expect(at(fold, 3).result).toEqual({ verdict: "incorrect", pick: 2, sure: 85, marks: null, thinking: "Exactly my words.", asTyped: false });
  });

  test("a result in another run keeps the tutor's reading", () => {
    const fold = foldTutor([open, sent(2, answered, 2), sent(4, "and the answer is C", 4), reply(5, say(grade("q1", "correct", ["pick: 3"])), 4)]);
    expect(at(fold, 5).result).toMatchObject({ pick: 3, thinking: "My reason." });
  });

  test("\"I don't know\" has no pick, and a hint overrides nothing", () => {
    const unknown = foldTutor([open, sent(2, "Answer to q1: I don't know", 2), reply(3, say(grade("q1", "unknown", ["pick: 1", "correct: 3"], "")), 2)]);
    expect(at(unknown, 3).result).toMatchObject({ pick: null, sure: null, thinking: "" });
    const practice = reply(1, say(ask("q1", "practice")));
    const hinted = foldTutor([practice, sent(2, "Answer to q1: hint", 2), reply(3, say(grade("q1", "incorrect", ["pick: 1"])), 2)]);
    expect(at(hinted, 3).result).toMatchObject({ pick: 1, thinking: "My reason." });
  });

  test("a pick no option has is not taken", () => {
    const fold = foldTutor([open, sent(2, 'Answer to q1: option 9, "x"', 2), reply(3, say(grade("q1", "incorrect")), 2)]);
    expect(at(fold, 3).result?.pick).toBe(1);
  });

  test("an id is the same id in any case", () => {
    const asked = reply(1, say(ask("Q1")));
    const flying = foldTutor([asked, sent(2, answered, 2)], { 2: ran(2, "running") });
    expect(waitsOnReply(flying.open!, [asked, sent(2, answered, 2)], { 2: ran(2, "running") })).toBe(true);
    const fold = foldTutor([asked, sent(2, answered, 2), reply(3, say(grade("q1", "incorrect"), why("q1")), 2)]);
    expect(fold.open).toBeNull();
    expect(at(fold, 3).result).toMatchObject({ pick: 2, sure: 85, thinking: "Exactly my words." });
    expect(at(fold, 3).why).toMatchObject({ state: "open", body: expect.stringContaining("It is 3: yes.") });
  });

  test("pasted cards in the thinking show as code", () => {
    const message = `${answered}\n\n<pasted_text>\nx = 1\n</pasted_text>`;
    const fold = foldTutor([open, sent(2, message, 2), reply(3, say(grade("q1", "incorrect")), 2)]);
    expect(at(fold, 3).result?.thinking).toBe("Exactly my words.\n\n```\nx = 1\n```");
  });

  test("a pasted card holding a fence shows whole, in a longer one", () => {
    const message = `${answered}\n\n<pasted_text>\n\`\`\`\`\nx = 1\n\`\`\`\`\n</pasted_text>`;
    const fold = foldTutor([open, sent(2, message, 2), reply(3, say(grade("q1", "incorrect")), 2)]);
    expect(at(fold, 3).result?.thinking).toBe("Exactly my words.\n\n`````\n````\nx = 1\n````\n`````");
  });

  test.each(["probe", "prediction", "check"])("a %s closes once its answer's run completes, keeping its card", (kind) => {
    const items = [reply(1, say(ask("q1", kind))), sent(2, answered, 2), reply(3, "No block here.", 2)];
    const done = foldTutor(items, { 2: ran(2, "completed") });
    expect(done.open).toBeNull();
    expect(at(done, 1).result).toBeNull();
    for (const status of ["running", "interrupted", "failed"] as const) {
      expect(foldTutor(items, { 2: ran(2, status) }).open?.id).toBe("q1");
    }
  });

  test("a steered answer counts, a side question and a hint do not", () => {
    const done = { 2: ran(2, "completed") };
    expect(foldTutor([open, sent(2, "Answer to q1: I don't know", 2, "steer")], done).open).toBeNull();
    expect(foldTutor([open, sent(2, "What does bounded mean?", 2)], done).open?.id).toBe("q1");
    expect(foldTutor([open, sent(2, "Answer to q1: hint", 2)], done).open?.id).toBe("q1");
    expect(foldTutor([open, sent(2, answered.replace("q1", "q9"), 2)], done).open?.id).toBe("q1");
  });

  test("a question written again after an answer is open again", () => {
    const fold = foldTutor([open, sent(2, answered, 2), reply(3, say(ask("q1")), 2)], { 2: ran(2, "completed") });
    expect(fold.open?.key).toBe("3:0");
  });

  test("a practice problem stays open through a completed wrong answer", () => {
    const fold = foldTutor([reply(1, say(ask("q1", "practice"))), sent(2, answered, 2), reply(3, say(grade("q1", "incorrect")), 2)], {
      2: ran(2, "completed"),
    });
    expect(fold.open?.id).toBe("q1");
  });
});

describe("a card shown elsewhere", () => {
  test("its block draws nothing, and its row goes when nothing else draws", () => {
    const fold = foldTutor([reply(1, say(ask("q1")))]);
    const without = withoutCard(fold, "1:0");
    expect(draws(without, 1)).toBe("none");
    expect(without.rows.has(1)).toBe(false);
    expect(without.open?.id).toBe("q1");
    expect(draws(fold, 1)).toBe("card");
  });

  test("a row with another card keeps it", () => {
    const fold = foldTutor([reply(1, say(ask("q1"))), reply(2, say(grade("q1", "correct"), ask("q2")))]);
    const without = withoutCard(fold, fold.open!.key);
    expect(without.rows.has(2)).toBe(true);
    expect(draws(without, 2, 0)).toBe("card");
    expect(draws(without, 2, 1)).toBe("none");
  });
});
