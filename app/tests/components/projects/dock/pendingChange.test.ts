import { describe, expect, test } from "bun:test";
import type { Proposal } from "@/lib/harness/proposals";
import { appliedCards, cardWaiting, pendingChange, type MarkedTask } from "@/components/projects/dock/pendingChange";

const DUE = "2026-12-09 12:59:00";
const NEXT = "2026-12-16 12:59:00";

function task(over: Partial<MarkedTask["task"]> = {}, tags: string[] | null = []): MarkedTask {
  return {
    task: { id: 7, title: "Q2", body: null, due_at: DUE, starts_at: null, estimate_minutes: null, column_id: "todo", project_id: 1, ...over },
    tags,
  };
}

function card(over: Partial<Proposal> & { state: Proposal["state"] }): Proposal {
  return { id: "10.0", item_id: 10, block: 0, thread_id: 1, kind: "TaskChanges", status: "pending", told: null, updated_at: "2026-12-07 10:00:00", made: [], ...over };
}

const move = (id = 7, extra: Record<string, unknown> = {}) => ({ id, from: { due: DUE }, to: { due: NEXT }, ...extra });
const of = (cards: Proposal[]) => Object.fromEntries(cards.map((c) => [c.id, c]));

describe("pendingChange", () => {
  test("a waiting change marks its task with the new due date", () => {
    const rows = of([card({ state: { changes: [move()] } })]);
    expect(pendingChange(rows, {}, 1, {}, task())).toEqual({ kind: "change", applied: false, due: NEXT, added: [], removed: [], other: [] });
  });

  test("only the dock's thread marks rows", () => {
    const rows = of([card({ thread_id: 2, state: { changes: [move()] } })]);
    expect(pendingChange(rows, {}, 1, {}, task())).toBeNull();
    expect(pendingChange(rows, {}, null, {}, task())).toBeNull();
  });

  test("included rows only, read from the live draft", () => {
    const rows = of([card({ state: { changes: [move()] } })]);
    expect(pendingChange(rows, { "10.0": { changes: [move(7, { included: false })] } }, 1, {}, task())).toBeNull();
    expect(pendingChange(of([card({ state: { changes: [move(7, { included: false })] } })]), {}, 1, {}, task())).toBeNull();
  });

  test("a task changed since the card was drawn loses its mark", () => {
    const rows = of([card({ state: { changes: [move()] } })]);
    expect(pendingChange(rows, {}, 1, {}, task({ due_at: "2026-12-10 12:59:00" }))).toBeNull();
    const tagged = of([card({ state: { changes: [{ id: 7, from: { tags: ["Study"] }, to: { tags: ["Study", "Assignment"] } }] } })]);
    expect(pendingChange(tagged, {}, 1, {}, task({}, ["Exam"]))).toBeNull();
    // Tags compare exactly, as Apply compares them: another case is a change.
    expect(pendingChange(tagged, {}, 1, {}, task({}, ["study"]))).toBeNull();
    expect(pendingChange(tagged, {}, 1, {}, task({}, ["Study"]))).toMatchObject({ added: ["Assignment"] });
    // A task whose tags the list can't name is not compared on them.
    expect(pendingChange(tagged, {}, 1, {}, task({}, null))).toMatchObject({ added: ["Assignment"] });
  });

  test("tags, status and other fields", () => {
    const rows = of([card({ state: { changes: [{ id: 7, from: { tags: ["Study", "Exam"], column: "todo", title: "Q2" }, to: { tags: ["Study", "Assignment"], column: "done", title: "Q2 (final)" } }] } })]);
    expect(pendingChange(rows, {}, 1, {}, task({}, ["Study", "Exam"]))).toEqual({ kind: "change", applied: false, column: "done", added: ["Assignment"], removed: ["Exam"], other: ["title"] });
  });

  test("an applied card marks solid until the dock settles it", () => {
    const applied = card({ status: "created", updated_at: "2026-12-07 10:05:00", state: { changes: [move()] } });
    const rows = of([applied]);
    // Before the list reloads the task still holds `from`; after, `to`.
    expect(pendingChange(rows, {}, 1, {}, task())).toMatchObject({ applied: true, due: NEXT });
    expect(pendingChange(rows, {}, 1, {}, task({ due_at: NEXT }))).toMatchObject({ applied: true });
    expect(pendingChange(rows, {}, 1, {}, task({ due_at: "2026-12-20 12:59:00" }))).toBeNull();
    const settled = appliedCards(rows, 1);
    expect(settled).toEqual({ "10.0": "2026-12-07 10:05:00" });
    expect(pendingChange(rows, {}, 1, settled, task({ due_at: NEXT }))).toBeNull();
    // Applied again (after an undo) it marks again.
    expect(pendingChange(of([{ ...applied, updated_at: "2026-12-07 10:09:00" }]), {}, 1, settled, task({ due_at: NEXT }))).toMatchObject({ applied: true });
  });

  test("undone, discarded and superseded cards mark nothing", () => {
    for (const status of ["undone", "discarded", "superseded"] as const) {
      expect(pendingChange(of([card({ status, state: { changes: [move()] } })]), {}, 1, {}, task())).toBeNull();
    }
  });

  test("a waiting card wins over an applied one, a newer over an older", () => {
    const rows = of([
      card({ id: "3.0", item_id: 3, status: "created", state: { changes: [{ id: 7, from: { due: DUE }, to: { due: "2026-12-12 12:59:00" } }] } }),
      card({ id: "4.0", item_id: 4, state: { changes: [move()] } }),
      card({ id: "5.0", item_id: 5, state: { changes: [{ id: 7, from: { due: DUE }, to: { due: "2026-12-18 12:59:00" } }] } }),
    ]);
    expect(pendingChange(rows, {}, 1, {}, task())).toMatchObject({ applied: false, due: "2026-12-18 12:59:00" });
  });

  test("a delete and new subtasks mark the task; new tasks mark nothing", () => {
    const del = of([card({ kind: "DeleteTasks", state: { tasks: [{ id: 7, included: true }, { id: 8, included: false }] } })]);
    expect(pendingChange(del, {}, 1, {}, task())).toEqual({ kind: "delete", applied: false });
    expect(pendingChange(del, {}, 1, {}, task({ id: 8 }))).toBeNull();
    const sub = of([card({ kind: "NewTasks", state: { items: [{ task: 7, subtasks: [{ title: "a" }, { title: "b", included: false }, { title: "c" }] }, { title: "Loose" }] } })]);
    expect(pendingChange(sub, {}, 1, {}, task())).toEqual({ kind: "subtasks", applied: false, count: 2 });
    expect(pendingChange(sub, {}, 1, {}, task({ id: 9 }))).toBeNull();
  });

  test("the closed dock's dot: a card waits in its thread", () => {
    expect(cardWaiting(of([card({ state: {} })]), 1)).toBe(true);
    expect(cardWaiting(of([card({ state: {} })]), 2)).toBe(false);
    expect(cardWaiting(of([card({ status: "created", state: {} })]), 1)).toBe(false);
    expect(cardWaiting({}, null)).toBe(false);
  });
});
