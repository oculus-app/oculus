import { describe, expect, test } from "bun:test";
import { blockKey, foldTutor } from "@/lib/harness/tutorCards";
import {
  countRows,
  practiceProblem,
  problemMessage,
  sessionPlace,
  sessionShows,
  stageIndex,
  stepGroups,
  stepOf,
} from "@/lib/harness/tutorPanel";
import { noCounts } from "@/lib/harness/tutorSession";
import type { HarnessItem } from "@/lib/harness/types";

const session = (mode: string, stage: string, fields: Record<string, string> = {}, notes = "") =>
  [
    "~~~tutor-session",
    ...Object.entries({ mode, stage, ...fields }).map(([k, v]) => `${k}: ${v}`),
    "---",
    ...(notes ? [notes] : []),
    "~~~",
  ].join("\n");
const map = (...statuses: string[]) =>
  ["~~~tutor-map", "---", ...statuses.map((s, i) => `n${i + 1} [${s}] Step ${i + 1}`), "~~~"].join("\n");
const ask = (id: string, kind = "check") =>
  `~~~tutor-question\nid: ${id}\nkind: ${kind}\ntype: choice\n---\nWhich?\n\n- A\n- B\n~~~`;
const grade = (id: string, verdict: string) => `~~~tutor-result\nid: ${id}\nverdict: ${verdict}\npick: 1\n---\n~~~`;

const reply = (id: number, ...blocks: string[]): HarnessItem => ({
  id,
  thread_id: 1,
  kind: "assistant",
  ref_id: null,
  content: [...blocks, "Words."].join("\n\n"),
  meta: null,
  created_at: "2026-11-27 10:00:00",
  run_id: id,
});

const told = (...items: HarnessItem[]) => foldTutor(items).session!;

describe("the plan's map", () => {
  const plan = reply(1, session("learn", "plan"), map("todo", "todo"));

  test("takes the buttons while the session is at plan", () => {
    expect(foldTutor([plan]).planMap).toBe(blockKey(1, 1));
    const teaching = reply(2, session("learn", "teach", { step: "n1" }), map("current", "todo"));
    expect(foldTutor([plan, teaching]).planMap).toBeNull();
  });

  test("is the newest one drawn, not a rewrite that draws nothing", () => {
    const same = reply(2, session("learn", "plan"), map("todo", "todo"));
    expect(foldTutor([plan, same]).planMap).toBe(blockKey(1, 1));
    const changed = reply(3, session("learn", "plan"), map("todo", "todo", "todo"));
    expect(foldTutor([plan, same, changed]).planMap).toBe(blockKey(3, 1));
  });
});

describe("an ended session's summary card", () => {
  const first = [
    reply(1, session("learn", "teach"), ask("q1")),
    reply(2, session("learn", "teach"), grade("q1", "correct")),
  ];
  const ended = reply(3, session("learn", "ended", {}, "Bounds"), map("passed", "told"));
  const summaryAt = (items: HarnessItem[], key: string) => {
    const drawn = foldTutor(items).blocks.get(key);
    return drawn?.draw === "summary" ? drawn.summary : null;
  };

  test("draws at the ending block, in a row that then draws", () => {
    const fold = foldTutor([...first, ended]);
    expect(fold.summaryCard).toBe(blockKey(3, 0));
    expect(fold.rows.has(3)).toBe(true);
    expect(summaryAt([...first, ended], blockKey(3, 0))).toMatchObject({
      weak: ["Bounds"],
      counts: { ...noCounts(), correct: 1 },
    });
  });

  test("draws once, however often the session is ended again", () => {
    const again = reply(4, session("learn", "ended", {}, "Bounds"));
    expect(foldTutor([...first, ended, again]).blocks.get(blockKey(4, 0))?.draw).toBe("none");
    expect(foldTutor([...first, ended, again]).summaryCard).toBe(blockKey(3, 0));
  });

  test("keeps its own counts and weak spots once another session begins", () => {
    const next = [
      reply(4, session("learn", "probe"), ask("q2")),
      reply(5, session("learn", "teach"), grade("q2", "incorrect")),
    ];
    const rows = [...first, ended, ...next];
    expect(summaryAt(rows, blockKey(3, 0))).toMatchObject({ weak: ["Bounds"], counts: { ...noCounts(), correct: 1 } });
    expect(foldTutor(rows).summaryCard).toBeNull();
  });

  test("goes when the same reply carries on", () => {
    const resumed = reply(3, session("learn", "ended"), session("learn", "teach"));
    expect(foldTutor([...first, resumed]).summaryCard).toBeNull();
    expect(summaryAt([...first, resumed], blockKey(3, 0))).toBeNull();
  });

  test("the session's run is its latest block's", () => {
    expect(foldTutor([...first, ended]).sessionRun).toBe(3);
    expect(foldTutor([...first, ended, reply(4, "Chat.")]).sessionRun).toBe(3);
  });
});

describe("whether the chat has a session to show", () => {
  const learn = told(reply(1, session("learn", "teach")));
  const over = told(reply(1, session("learn", "ended")));

  test("in its own mode, ended or not", () => {
    expect(sessionShows("learn", learn, undefined)).toBe(true);
    expect(sessionShows("learn", over, undefined)).toBe(true);
    expect(sessionShows("learn", null, undefined)).toBe(false);
    expect(sessionShows("practice", learn, undefined)).toBe(false);
  });

  test("switching to Chat closes it", () => {
    expect(sessionShows("chat", learn, "learn")).toBe(false);
    expect(sessionShows("chat", learn, undefined)).toBe(false);
  });

  test("a session the skill runs in Chat shows until it ends", () => {
    expect(sessionShows("chat", learn, null)).toBe(true);
    expect(sessionShows("chat", over, null)).toBe(false);
  });
});

describe("what the panel says", () => {
  const teaching = told(reply(1, session("learn", "teach", { step: "n2" }), map("passed", "current", "todo")));

  test("the step and the stage", () => {
    expect(stepOf(teaching)).toEqual({ n: 2, of: 3, label: "Step 2" });
    expect(stageIndex(teaching)).toBe(2);
    expect(sessionPlace(teaching, "learn", null)).toBe("Step 2 of 3");
    expect(sessionPlace(told(reply(1, session("learn", "teach"))), "learn", null)).toBe("Lesson");
    expect(sessionPlace(told(reply(1, session("learn", "probe"))), "learn", null)).toBe("Warm-up");
    expect(sessionPlace(told(reply(1, session("learn", "close"))), "learn", null)).toBe("Review");
    expect(sessionPlace(told(reply(1, session("learn", "ended"))), "learn", null)).toBe("Summary");
  });

  test("an open problem has no target, an ended one does", () => {
    const open = told(reply(1, session("practice", "practice", { problem: "1", hints: "2" })));
    expect(practiceProblem(open, "practice", null)).toEqual({ number: 1, hints: 2, target: null });
    expect(sessionPlace(open, "practice", null)).toBe("Problem 1");
    const done = told(reply(1, session("practice", "practice", { problem: "1", target: "Squeezing" })));
    expect(practiceProblem(done, "practice", null)?.target).toBe("Squeezing");
  });

  test("an open card is an open problem, whatever the block says", () => {
    const rows = [reply(1, session("practice", "practice", { target: "Squeezing" }), ask("q1", "practice"))];
    const { session: state, open } = foldTutor(rows);
    expect(practiceProblem(state!, "practice", open)).toEqual({ number: null, hints: null, target: null });
    expect(problemMessage("hint", open)).toBe("Answer to q1: hint");
    expect(problemMessage("solution", open)).toBe("Answer to q1: show the solution");
    expect(problemMessage("hint", null)).toBe("hint");
    expect(problemMessage("solution", null)).toBe("show the solution");
  });

  test("steps by how they went, and only the counts there are", () => {
    const map_ = told(reply(1, session("learn", "close"), map("passed", "told", "skipped", "todo"))).map;
    expect(stepGroups(map_).map((g) => [g.heading, g.nodes.length])).toEqual([
      ["Passed", 1],
      ["Not checked", 1],
      ["Skipped", 1],
    ]);
    expect(stepGroups(null)).toEqual([]);
    expect(countRows({ ...noCounts(), correct: 2, shown: 1 })).toEqual([
      { label: "Correct", n: 2 },
      { label: "Solution shown", n: 1 },
    ]);
  });
});
