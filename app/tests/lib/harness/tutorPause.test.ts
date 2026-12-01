import { describe, expect, test } from "bun:test";
import { promptHistoryEntries } from "@/lib/harness/promptHistory";
import { foldTutor } from "@/lib/harness/tutorCards";
import { continueMessage, isContinueMessage, isPauseMessage, PAUSE_MESSAGE, pauseOffer, sendsEmpty } from "@/lib/harness/tutorPause";
import type { TutorSession } from "@/lib/harness/tutorSession";
import { noCounts } from "@/lib/harness/tutorSession";
import type { HarnessItem } from "@/lib/harness/types";

const session = (stage: TutorSession["stage"], mode: TutorSession["mode"] = "learn"): TutorSession => ({
  stage,
  mode,
  goal: null,
  step: null,
  problem: null,
  hints: null,
  target: null,
  weak: [],
  map: null,
  counts: noCounts(),
});

describe("pauseOffer", () => {
  test("offers a pause while the mode's session says it is running", () => {
    for (const stage of ["probe", "plan", "teach", "close"] as const) {
      expect(pauseOffer("learn", null, session(stage))).toEqual({ shown: true, paused: null, lifts: false });
    }
    expect(pauseOffer("practice", "new", session("practice", "practice")).paused).toBe("new");
  });

  test("offers none before a block, in Chat or from the other mode's session", () => {
    const none = { shown: false, paused: null, lifts: false };
    expect(pauseOffer("learn", null, null)).toEqual(none);
    expect(pauseOffer("learn", null, session(null))).toEqual(none);
    expect(pauseOffer("chat", "told", session("teach"))).toEqual(none);
    expect(pauseOffer("practice", null, session("teach"))).toEqual(none);
  });

  test("keeps the way out of a saved pause, until its session ends", () => {
    expect(pauseOffer("learn", "told", null)).toEqual({ shown: true, paused: "told", lifts: false });
    expect(pauseOffer("learn", "told", session("ended"))).toEqual({ shown: false, paused: null, lifts: true });
    expect(pauseOffer("learn", null, session("ended")).lifts).toBe(false);
    // The ended session is the other mode's: this one's pause stands.
    expect(pauseOffer("practice", "told", session("ended")).paused).toBe("told");
  });
});

describe("sendsEmpty", () => {
  const idle = { paused: "new" as const, empty: true, picked: false, running: false, queued: false, asked: false };

  test("only until the pause is told, from an empty idle box with no pick", () => {
    expect(sendsEmpty(idle)).toBe(true);
    for (const change of [
      { paused: "told" as const },
      { paused: null },
      { empty: false },
      { picked: true },
      { running: true },
      { queued: true },
      { asked: true },
    ]) {
      expect(sendsEmpty({ ...idle, ...change })).toBe(false);
    }
  });
});

describe("a pause's messages", () => {
  const row = (id: number, kind: HarnessItem["kind"], content: string): HarnessItem => ({
    id,
    thread_id: 1,
    kind,
    ref_id: null,
    content,
    meta: null,
    created_at: "2026-11-28 10:00:00",
    run_id: kind === "assistant" ? 1 : 2,
  });

  test("are known, and left out of ArrowUp history", () => {
    const sent = [PAUSE_MESSAGE, continueMessage("learn"), continueMessage("practice")];
    expect(sent.every(isPauseMessage)).toBe(true);
    expect(isPauseMessage("Continue lesson two")).toBe(false);
    expect(sent.map(isContinueMessage)).toEqual([false, true, true]);
    const rows = ["Teach me", ...sent].map((content, i) => row(i + 1, "user", content));
    expect(promptHistoryEntries(rows).map((e) => e.prompt)).toEqual(["Teach me"]);
  });

  test("answer no open question", () => {
    const asked = "~~~tutor-question\nid: q1\nkind: check\ntype: choice\n---\nWhich?\n\n- A\n- B\n~~~";
    const rows = [row(1, "assistant", asked), row(2, "user", PAUSE_MESSAGE)];
    const runs = { 2: { id: 2, status: "completed" as const, delivery: "delivered" as const, answer_item_id: null, started_ms: 0, ended_ms: null } };
    expect(foldTutor(rows, runs).open?.id).toBe("q1");
  });
});
