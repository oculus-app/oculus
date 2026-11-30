import { describe, expect, test } from "bun:test";
import { flattenPreview } from "@/lib/harness/reads";
import { blockKey, foldTutor } from "@/lib/harness/tutorCards";
import { noCounts, parseMap, parseSession } from "@/lib/harness/tutorSession";
import type { HarnessItem, HarnessRun } from "@/lib/harness/types";

const session = (fields: Record<string, string>, notes = "") =>
  ["~~~tutor-session", ...Object.entries(fields).map(([k, v]) => `${k}: ${v}`), "---", ...(notes ? [notes] : []), "~~~"].join("\n");

const learn = (stage: string, fields: Record<string, string> = {}, notes = "") =>
  session({ mode: "learn", stage, ...fields }, notes);
const practice = (stage: string, fields: Record<string, string> = {}, notes = "") =>
  session({ mode: "practice", stage, ...fields }, notes);

const map = (...lines: string[]) => ["~~~tutor-map", "---", ...lines, "~~~"].join("\n");
const route = (...statuses: string[]) =>
  map(
    ...["Bounded sequences", "Sandwich theorem", "Oscillating terms"].map(
      (label, i) => `n${i + 1} [${statuses[i] ?? "todo"}] ${label}`,
    ),
    "n1 --> n2",
    "n2 --> n3",
  );

const ask = (id: string, kind = "check") =>
  `~~~tutor-question\nid: ${id}\nkind: ${kind}\ntype: choice\n---\nWhich?\n\n- A\n- B\n~~~`;
const grade = (id: string, verdict: string, extra = "") =>
  `~~~tutor-result\nid: ${id}\nverdict: ${verdict}\npick: 1\n${extra}---\n~~~`;

function reply(id: number, blocks: string[], run: number | null = id): HarnessItem {
  return {
    id,
    thread_id: 1,
    kind: "assistant",
    ref_id: null,
    content: [...blocks, "Words."].join("\n\n"),
    meta: null,
    created_at: "2026-11-27 10:00:00",
    run_id: run,
  };
}

const state = (...items: HarnessItem[]) => foldTutor(items).session!;
const draws = (items: HarnessItem[], row: number, index: number) => foldTutor(items).blocks.get(blockKey(row, index))?.draw;
const statuses = (...items: HarnessItem[]) => state(...items).map!.nodes.map((n) => n.status);

describe("reading the session blocks", () => {
  test("every field is read", () => {
    const block = parseSession(
      "mode: practice\nstage: close\ngoal: Limits.\nstep: n2\nproblem: 3\nhints: 0\ntarget: Squeezing\n---\n- Bounds must agree\n\nQuotients",
    );
    expect(block).toEqual({
      stage: "close",
      mode: "practice",
      goal: "Limits.",
      step: "n2",
      problem: 3,
      hints: 0,
      target: "Squeezing",
      notes: ["Bounds must agree", "Quotients"],
    });
  });

  test("a field left out, written none or unreadable is unknown", () => {
    const block = parseSession("stage: Teach\nmode: quiz\ngoal: none\nproblem: two\nhints: 6\n---\nnone");
    expect(block).toEqual({
      stage: "teach",
      mode: null,
      goal: null,
      step: null,
      problem: null,
      hints: null,
      target: null,
      notes: [],
    });
  });

  test.each([
    ["no stage", "mode: learn\n---"],
    ["an unknown stage", "stage: revise\n---"],
  ])("a block with %s is not a session", (_, source) => {
    expect(parseSession(source)).toBeNull();
  });

  test("a map keeps its steps in order, with or without the rule", () => {
    const body = "n2 [current] Sandwich: bounds\nn1 [ Passed ] Bounded\n\nn1 --> n2";
    const expected = {
      nodes: [
        { id: "n2", status: "current" as const, label: "Sandwich: bounds" },
        { id: "n1", status: "passed" as const, label: "Bounded" },
      ],
      edges: [["n1", "n2"] as [string, string]],
    };
    expect(parseMap(`---\n${body}`)).toEqual(expected);
    expect(parseMap(body)).toEqual(expected);
  });

  test.each([
    ["no node", "---"],
    ["a line that is neither", "---\nn1 [todo] One\nflowchart TD"],
    ["a chain of arrows", "---\nn1 [todo] One\nn2 [todo] Two\nn1 --> n2 --> n1"],
    ["an unknown status", "---\nn1 [done] One"],
    ["an id used twice", "---\nn1 [todo] One\nn1 [todo] Two"],
    ["an arrow to no node", "---\nn1 [todo] One\nn1 --> n2"],
    ["a node with no label", "---\nn1 [todo]"],
  ])("a map with %s is not a map", (_, source) => {
    expect(parseMap(source)).toBeNull();
  });
});

describe("the session a thread tells", () => {
  const probe = reply(1, [learn("probe", { goal: "none" })]);
  const planned = reply(2, [learn("plan", { goal: "Squeeze a sequence." }), route()]);
  const teaching = reply(3, [learn("teach", { goal: "Squeeze a sequence.", step: "n1" }), route("current")]);

  test("a thread with no session block has no session", () => {
    expect(foldTutor([reply(1, ["Hello"])]).session).toBeNull();
    expect(foldTutor([reply(1, [ask("q1"), grade("q1", "correct")])]).session).toBeNull();
  });

  test("the newest block is the whole state", () => {
    expect(state(probe)).toMatchObject({ stage: "probe", mode: "learn", goal: null, map: null, weak: [] });
    expect(state(probe, planned)).toMatchObject({ stage: "plan", goal: "Squeeze a sequence.", step: null });
    expect(state(probe, planned, teaching)).toMatchObject({ stage: "teach", step: "n1" });
    expect(state(probe, planned, teaching, reply(4, [learn("teach")]))).toMatchObject({ goal: null, step: null });
  });

  test("close tells no weak spots; the ended block does", () => {
    const closing = reply(4, [learn("close", {}, "Bounds")]);
    expect(state(teaching, closing)).toMatchObject({ stage: "close", weak: [] });
    const ended = reply(5, [learn("ended", {}, "- Bounds\n- Quotients"), route("passed", "told", "skipped")]);
    expect(state(teaching, closing, ended)).toMatchObject({ stage: "ended", weak: ["Bounds", "Quotients"] });
    expect(statuses(teaching, closing, ended)).toEqual(["passed", "told", "skipped"]);
  });

  test("the step is the current node over a mark that disagrees", () => {
    const behind = reply(3, [learn("teach", { step: "n2" }), route("current")]);
    expect(statuses(behind)).toEqual(["todo", "current", "todo"]);
    expect(statuses(reply(3, [learn("teach", { step: "n2" }), route("passed", "told")]))).toEqual(["passed", "told", "todo"]);
    expect(statuses(reply(3, [learn("teach", { step: "n9" }), route("current")]))).toEqual(["current", "todo", "todo"]);
  });

  test("the step is the current node when no node is marked current", () => {
    expect(statuses(reply(3, [learn("teach", { step: "n1" }), route()]))).toEqual(["current", "todo", "todo"]);
    expect(statuses(reply(3, [learn("teach", { step: "n2" }), route("passed")]))).toEqual(["passed", "current", "todo"]);
  });

  test("a rewind takes the state back with its rows", () => {
    const rows = [probe, planned, teaching];
    expect(state(...rows).stage).toBe("teach");
    expect(state(...rows.slice(0, 2))).toMatchObject({ stage: "plan" });
    expect(statuses(...rows.slice(0, 2))).toEqual(["todo", "todo", "todo"]);
    expect(foldTutor([]).session).toBeNull();
  });

  test("an unreadable block stays as its source and changes nothing", () => {
    const bad = reply(4, [session({ stage: "revise" }), map("n1 [done] One")]);
    expect(draws([teaching, bad], 4, 0)).toBe("source");
    expect(draws([teaching, bad], 4, 1)).toBe("source");
    expect(foldTutor([teaching, bad]).rows.has(4)).toBe(true);
    expect(state(teaching, bad)).toMatchObject({ stage: "teach", step: "n1" });
  });

  test("a block left unclosed is its source", () => {
    const cut = { ...reply(1, []), content: "~~~tutor-session\nstage: plan" };
    expect(draws([cut], 1, 0)).toBe("source");
    expect(foldTutor([cut]).session).toBeNull();
  });

  test("the student's own blocks and a superseded attempt's are not read", () => {
    const typed: HarnessItem = { ...teaching, id: 9, kind: "user" };
    expect(foldTutor([typed]).session).toBeNull();
    const old = { ...teaching, attempt_id: 1 };
    const steer: HarnessItem = { ...reply(4, []), kind: "steer", content: "wait", run_id: 3, attempt_id: 1 };
    const runs = { 3: { id: 3, status: "completed", active_attempt_id: 2 } as HarnessRun };
    expect(foldTutor([old, steer], runs).session).toBeNull();
  });

  test("a thread's preview leaves the blocks out", () => {
    expect(flattenPreview(planned.content)).toBe("Words.");
  });
});

describe("one chat's sessions", () => {
  const first = [
    reply(1, [learn("teach", { step: "n1" }), route("current")]),
    reply(2, [learn("teach", { step: "n1" }), grade("q1", "correct")]),
  ];
  first.unshift(reply(0, [ask("q1")]));
  const ended = reply(3, [learn("ended", {}, "Bounds"), route("passed", "skipped", "skipped")]);

  test("an ended session stays until another begins", () => {
    // A later ended block, as a follow-up question might get, keeps the session.
    const again = reply(4, [learn("ended", {}, "Bounds")]);
    expect(state(...first, ended, again)).toMatchObject({ stage: "ended", weak: ["Bounds"], counts: { correct: 1 } });
    expect(state(...first, ended, again).map).not.toBeNull();
  });

  test("a block after the ending one starts afresh", () => {
    const next = reply(4, [learn("probe")]);
    expect(state(...first, ended, next)).toEqual({
      stage: "probe",
      mode: "learn",
      goal: null,
      step: null,
      problem: null,
      hints: null,
      target: null,
      weak: [],
      map: null,
      counts: noCounts(),
    });
  });

  test("the ending reply written twice stays one session", () => {
    const twice = [
      reply(3, [learn("ended", {}, "Bounds")], 3),
      reply(4, [learn("ended", {}, "Bounds"), route("passed")], 3),
    ];
    expect(state(...first, ...twice)).toMatchObject({ stage: "ended", counts: { correct: 1 } });
  });

  test("another mode starts afresh, and its results are its own", () => {
    const drill = reply(4, [practice("practice", { problem: "1" })]);
    expect(state(...first, drill)).toMatchObject({ mode: "practice", problem: 1, map: null, counts: noCounts() });
  });

  test("a new session's first reply counts a result written above its block", () => {
    const next = reply(5, [grade("q2", "incorrect"), learn("teach")]);
    expect(state(...first, ended, reply(4, [ask("q2")], 4), next).counts).toEqual({ ...noCounts(), incorrect: 1 });
  });

  test("a switch to Chat writes nothing, so the session is still there", () => {
    expect(state(...first, reply(4, ["Answered in Chat."]))).toMatchObject({ stage: "teach", counts: { correct: 1 } });
  });
});

describe("which map a reply draws", () => {
  const plan = reply(1, [learn("plan"), route()]);

  test("the first map of a session draws, with its source", () => {
    const drawn = foldTutor([plan]).blocks.get(blockKey(1, 1));
    expect(drawn?.draw).toBe("map");
    expect(drawn?.draw === "map" && drawn.source).toContain("n1 [todo] Bounded sequences");
    expect(foldTutor([plan]).rows.has(1)).toBe(true);
    expect(draws([plan], 1, 0)).toBe("none");
  });

  test("a change of status alone draws nothing, and the state follows it", () => {
    const moved = reply(2, [learn("teach", { step: "n2" }), route("passed", "current")]);
    expect(draws([plan, moved], 2, 1)).toBe("none");
    expect(foldTutor([plan, moved]).rows.has(2)).toBe(false);
    expect(statuses(plan, moved)).toEqual(["passed", "current", "todo"]);
    // The drawn map keeps its own statuses.
    const first = foldTutor([plan, moved]).blocks.get(blockKey(1, 1));
    expect(first?.draw === "map" && first.map.nodes[0].status).toBe("todo");
  });

  test.each([
    ["a new step", map("n1 [todo] Bounded sequences", "n2 [todo] Sandwich theorem", "n3 [todo] Oscillating terms", "n4 [todo] Bounds", "n1 --> n2", "n2 --> n3", "n4 --> n2")],
    ["a renamed step", route().replace("Sandwich theorem", "Squeeze theorem")],
    ["a new arrow", route().replace("n2 --> n3", "n2 --> n3\nn1 --> n3")],
    ["another order", map("n2 [todo] Sandwich theorem", "n1 [todo] Bounded sequences", "n3 [todo] Oscillating terms", "n1 --> n2", "n2 --> n3")],
  ])("%s draws again", (_, changed) => {
    expect(draws([plan, reply(2, [changed])], 2, 0)).toBe("map");
  });

  test("arrows listed in another order are the same map", () => {
    const shuffled = route().replace("n1 --> n2\nn2 --> n3", "n2 --> n3\nn1 --> n2");
    expect(draws([plan, reply(2, [shuffled])], 2, 0)).toBe("none");
  });

  test("a map written twice in a run is one drawing, at the latest", () => {
    const rows = [reply(1, [learn("plan"), route()], 1), reply(2, [learn("plan"), route("current")], 1)];
    expect(draws(rows, 1, 1)).toBe("none");
    expect(draws(rows, 2, 1)).toBe("map");
    expect(foldTutor(rows).rows.has(1)).toBe(false);
  });

  test("the next session's first map draws, though it is the same", () => {
    const rows = [plan, reply(2, [learn("ended")]), reply(3, [learn("plan"), route()])];
    expect(draws(rows, 3, 1)).toBe("map");
    expect(draws(rows, 1, 1)).toBe("map");
  });

  const skipped = route("passed", "skipped", "skipped");
  const teach = reply(2, [learn("teach", { step: "n2" }), route("passed", "current")]);

  test.each(["close", "ended"])("the reply that reaches %s draws its map, though only statuses changed", (stage) => {
    const rows = [plan, teach, reply(3, [learn(stage), skipped])];
    const drawn = foldTutor(rows).blocks.get(blockKey(3, 1));
    expect(drawn?.draw === "map" && drawn.map.nodes.map((n) => n.status)).toEqual(["passed", "skipped", "skipped"]);
    // The step before it still draws nothing.
    expect(draws(rows, 2, 1)).toBe("none");
  });

  test("ending after the wrap-up draws the final map again, unchanged as it is", () => {
    const rows = [plan, reply(2, [learn("close"), skipped]), reply(3, [learn("ended"), skipped])];
    expect(draws(rows, 2, 1)).toBe("map");
    expect(draws(rows, 3, 1)).toBe("map");
  });

  test.each(["close", "ended"])("a later reply still at %s draws only a changed map", (stage) => {
    const rows = [plan, reply(2, [learn(stage), skipped]), reply(3, [learn(stage), route("passed", "passed", "skipped")])];
    expect(draws(rows, 3, 1)).toBe("none");
  });

  test("a run that reaches close in one row and writes the map in the next draws it", () => {
    const rows = [plan, reply(2, [learn("close")], 2), reply(3, [skipped], 2)];
    expect(draws(rows, 3, 0)).toBe("map");
  });
});

describe("a session's results", () => {
  const start = reply(1, [learn("teach")]);

  test("check and practice questions count by their latest verdict", () => {
    const rows = [
      start,
      reply(2, [ask("q1", "probe"), ask("q2", "prediction"), ask("q3")]),
      reply(3, [grade("q1", "correct"), grade("q2", "correct"), grade("q3", "unknown")]),
      reply(4, [ask("q4", "practice")]),
      reply(5, [grade("q4", "incorrect")]),
      reply(6, [grade("q4", "partly", "solved: yes\n")]),
    ];
    expect(state(...rows).counts).toEqual({ ...noCounts(), unknown: 1, partly: 1 });
  });

  test("a withdrawn question counts for nothing", () => {
    const rows = [start, reply(2, [ask("q1", "practice")]), reply(3, [grade("q1", "incorrect")]), reply(4, [grade("q1", "withdrawn")])];
    expect(state(...rows).counts).toEqual(noCounts());
  });

  test("a rewound result is not counted", () => {
    const rows = [start, reply(2, [ask("q1")]), reply(3, [grade("q1", "shown")])];
    expect(state(...rows).counts.shown).toBe(1);
    expect(state(...rows.slice(0, 2)).counts.shown).toBe(0);
  });
});

describe("a practice session", () => {
  const open = reply(1, [practice("practice", { problem: "1", hints: "none", target: "Squeezing" }), ask("q1", "practice")]);

  test("no target is told while its problem's card is open", () => {
    expect(state(open)).toMatchObject({ stage: "practice", problem: 1, hints: null, target: null });
  });

  test("an ended problem tells its target and hint level", () => {
    const solved = reply(2, [practice("practice", { problem: "1", hints: "2", target: "Squeezing" }), grade("q1", "correct")]);
    expect(state(open, solved)).toMatchObject({ hints: 2, target: "Squeezing", counts: { correct: 1 } });
  });
});
