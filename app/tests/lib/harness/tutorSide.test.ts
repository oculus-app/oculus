import { describe, expect, test } from "bun:test";
import { blockKey, foldTutor, type TutorFold } from "@/lib/harness/tutorCards";
import {
  clampBox,
  defaultBox,
  dragBox,
  MIN_BOX,
  parseWithdraw,
  questionName,
  sideContext,
  withdrawMessage,
  type Pane,
} from "@/lib/harness/tutorSide";
import type { HarnessItem } from "@/lib/harness/types";

const block = (name: string, header: string[], body?: string) =>
  [`~~~tutor-${name}`, ...header, ...(body == null ? [] : ["---", body]), "~~~"].join("\n");

const ask = (id: string, kind = "check", stem = "Which row?") =>
  block("question", [`id: ${id}`, `kind: ${kind}`, "type: choice"], `${stem}\n\n- First\n- Second`);

const grade = (id: string, verdict: string, extra: string[] = ["pick: 1", "correct: 2", "sure: 70"]) =>
  block("result", [`id: ${id}`, `verdict: ${verdict}`, ...extra], "My reason.");

const why = (id: string) => block("why", [`id: ${id}`], "Because.");
const stage = (name: string) => block("session", [`stage: ${name}`, "mode: learn"]);

function row(id: number, content: string, kind: HarnessItem["kind"] = "assistant"): HarnessItem {
  return {
    id,
    thread_id: 1,
    kind,
    ref_id: null,
    content,
    meta: null,
    created_at: "2026-11-28 10:00:00",
    run_id: id,
  };
}

const reply = (id: number, ...blocks: string[]) => row(id, blocks.join("\n\n"));
const said = (id: number, text: string) => row(id, text, "user");

const sides = (fold: TutorFold) => [...fold.sides.values()].map((s) => s.question.id);
const draws = (fold: TutorFold, at: number, index = 0) => fold.blocks.get(blockKey(at, index))?.draw;

describe("which questions have a side window", () => {
  test("a finished one, and never the open one", () => {
    const fold = foldTutor([reply(2, ask("q1")), reply(4, grade("q1", "incorrect"), why("q1"), ask("q2"))]);
    expect(sides(fold)).toEqual(["q1"]);
    expect(fold.open?.id).toBe("q2");
    const [side] = fold.sides.values();
    expect(side).toMatchObject({ since: "2:0", anchor: 2, correct: 2, why: "Because.", withdrawable: true });
    expect(side.result?.verdict).toBe("incorrect");
  });

  test("a probe's waits until the probe ends", () => {
    const probing = [reply(2, stage("probe"), ask("q1", "probe")), reply(4, stage("probe"), grade("q1", "correct"))];
    expect(sides(foldTutor(probing))).toEqual([]);
    expect(sides(foldTutor([...probing, reply(6, stage("plan"), why("q1"))]))).toEqual(["q1"]);
    // Ended with no explanation: the session moved past the probe.
    expect(sides(foldTutor([...probing, reply(6, stage("ended"))]))).toEqual(["q1"]);
  });

  test("a practice problem's waits until it is solved or shown", () => {
    const tried = [reply(2, ask("q1", "practice")), reply(4, grade("q1", "partly", ["pick: 1"]))];
    expect(sides(foldTutor(tried))).toEqual([]);
    for (const verdict of ["correct", "shown", "withdrawn"]) {
      const fold = foldTutor([...tried, reply(6, grade("q1", verdict, ["pick: 2"]))]);
      expect(sides(fold)).toEqual(["q1"]);
    }
  });

  test("a reused id gets a chat of its own, and only the newest may be withdrawn", () => {
    const fold = foldTutor([
      reply(2, ask("q1")),
      reply(4, grade("q1", "correct")),
      reply(6, ask("q1", "check", "Another?")),
      reply(8, grade("q1", "correct")),
    ]);
    expect([...fold.sides.values()].map((s) => [s.anchor, s.withdrawable])).toEqual([
      [2, false],
      [6, true],
    ]);
  });
});

describe("a question withdrawn as faulty", () => {
  const thread = [reply(2, ask("q1")), reply(4, grade("q1", "incorrect"), why("q1"))];
  const withdrawn = [...thread, said(5, withdrawMessage("q1"))];

  test("leaves one line where its card was and counts for nothing", () => {
    expect(foldTutor([reply(1, stage("teach")), ...thread]).session?.counts.incorrect).toBe(1);
    const fold = foldTutor([reply(1, stage("teach")), ...withdrawn]);
    expect(draws(fold, 4)).toBe("withdrawn");
    expect(draws(fold, 2)).toBe("none");
    expect(fold.session?.counts.incorrect).toBe(0);
    expect(fold.sides.get("2:0")).toMatchObject({ faulty: true, withdrawable: false });
  });

  test("stays so when the tutor writes its withdrawn result and asks anew", () => {
    const fold = foldTutor([...withdrawn, reply(6, grade("q1", "withdrawn", []), ask("q2"))]);
    expect(draws(fold, 4)).toBe("withdrawn");
    expect(draws(fold, 6)).toBe("none");
    expect(fold.open?.id).toBe("q2");
  });

  test("is no longer open, even with no card yet", () => {
    const fold = foldTutor([reply(2, ask("q1")), said(3, "q1 is faulty. Withdraw it and ask a replacement.")]);
    expect(fold.open).toBeNull();
    expect(draws(fold, 2)).toBe("withdrawn");
  });

  test("is read only from the app's own sentence", () => {
    expect(withdrawMessage("q2")).toBe("Q2 is faulty. Withdraw it and ask a replacement.");
    expect(parseWithdraw(withdrawMessage("q2"))).toBe("q2");
    expect(parseWithdraw("I think q2 is faulty. Withdraw it and ask a replacement.")).toBeNull();
    expect(parseWithdraw("q2 is faulty.")).toBeNull();
    expect(questionName("limits-1")).toBe("limits-1");
  });
});

describe("what a window's turn is told", () => {
  const thread = [reply(2, ask("q1")), reply(4, grade("q1", "incorrect"), why("q1"), ask("q2", "check", "Next?"))];

  test("the question, its result and Why, and the open question", () => {
    const fold = foldTutor(thread);
    const context = sideContext(fold.sides.get("2:0")!, fold.open);
    expect(context.question).toEqual({ id: "q1", kind: "check", stem: "Which row?", options: ["First", "Second"] });
    expect(context.outcome).toEqual({
      verdict: "incorrect",
      pick: 1,
      correct: 2,
      sure: 70,
      answer: "My reason.",
      marks: null,
      why: "Because.",
    });
    expect(context.open?.id).toBe("q2");
    expect(context.open?.stem).toBe("Next?");
  });

  test("nothing of a withdrawn question's result", () => {
    const fold = foldTutor([...thread, said(5, withdrawMessage("q1"))]);
    expect(sideContext(fold.sides.get("2:0")!, null).outcome).toEqual({
      verdict: "withdrawn",
      pick: null,
      correct: null,
      sure: null,
      answer: null,
      marks: null,
      why: null,
    });
  });
});

describe("where a window sits", () => {
  const wide: Pane = { width: 1100, height: 800, header: 48, dock: 140, aside: 304 };

  test("bottom right of the column, clear of Thread info and the message box", () => {
    expect(defaultBox(wide, [])).toEqual({ x: 1100 - 360 - 304, y: 800 - 140 - 400 - 4, w: 360, h: 400 });
    expect(defaultBox({ ...wide, aside: 0 }, []).x).toBe(1100 - 360 - 12);
  });

  test("smaller in a narrow pane", () => {
    expect(defaultBox({ ...wide, width: 600, aside: 0 }, [])).toMatchObject({ x: 288, w: 300, h: 320 });
  });

  test("beside a pinned window, or a step up and left where there is no room", () => {
    const first = defaultBox({ ...wide, aside: 0 }, []);
    expect(defaultBox({ ...wide, aside: 0 }, [first])).toMatchObject({ x: first.x - 360 - 8, y: first.y });
    const small: Pane = { width: 600, height: 700, header: 48, dock: 140, aside: 0 };
    const pinned = defaultBox(small, []);
    const second = defaultBox(small, [pinned]);
    expect(second).toMatchObject({ x: pinned.x - 28, y: pinned.y - 28 });
    // Each further one steps from the leftmost.
    expect(defaultBox(small, [pinned, second])).toMatchObject({ x: second.x - 28, y: second.y - 28 });
  });

  test("always inside the pane", () => {
    const pane = { width: 500, height: 400 };
    expect(clampBox({ x: 900, y: -50, w: 360, h: 600 }, pane)).toEqual({ x: 132, y: 8, w: 360, h: 384 });
    expect(dragBox({ x: 20, y: 20, w: 300, h: 250 }, "move", 900, 900, pane)).toMatchObject({ x: 192, y: 142 });
  });

  test("never over the chat header, where End session is", () => {
    const short: Pane = { width: 900, height: 420, header: 48, dock: 140, aside: 0 };
    expect(defaultBox(short, []).y).toBeGreaterThanOrEqual(48 + 8);
    expect(clampBox({ x: 100, y: 0, w: 300, h: 250 }, short).y).toBe(48 + 8);
    expect(dragBox({ x: 100, y: 100, w: 300, h: 250 }, "move", 0, -900, short).y).toBe(48 + 8);
    expect(dragBox({ x: 100, y: 100, w: 300, h: 250 }, "n", 0, -900, short).y).toBe(48 + 8);
  });

  test("a resize keeps the far side and the least size", () => {
    const pane = { width: 800, height: 600 };
    const box = { x: 100, y: 100, w: 360, h: 300 };
    expect(dragBox(box, "se", 40, 20, pane)).toEqual({ x: 100, y: 100, w: 400, h: 320 });
    expect(dragBox(box, "nw", 900, 900, pane)).toEqual({ x: 460 - MIN_BOX.w, y: 400 - MIN_BOX.h, ...MIN_BOX });
    expect(dragBox(box, "w", -900, 0, pane)).toEqual({ x: 8, y: 100, w: 452, h: 300 });
  });
});
