import { expect, test } from "bun:test";
import { NO_SELECTION, selectionReducer, type SelectableRow } from "@/components/projects/lists/selection";

const ROWS: SelectableRow[] = [
  { key: "doing/t1", id: 1 },
  { key: "doing/t2", id: 2 },
  { key: "todo/t3", id: 3 },
  { key: "todo/t4", id: 4 },
  { key: "todo/t5", id: 5 },
];

test("toggle adds a task id and removes it again", () => {
  const one = selectionReducer(NO_SELECTION, { type: "toggle", id: 4, key: "todo/t4" });
  expect([...one.ids]).toEqual([4]);
  const two = selectionReducer(one, { type: "toggle", id: 7, key: "todo/t7" });
  expect([...two.ids]).toEqual([4, 7]);
  expect([...selectionReducer(two, { type: "toggle", id: 4, key: "todo/t4" }).ids]).toEqual([7]);
});

test("range selects every row between anchor and target, adjusts on overshoot, and works upward", () => {
  const anchored = selectionReducer(NO_SELECTION, { type: "toggle", id: 2, key: "doing/t2" });
  const down = selectionReducer(anchored, { type: "range", target: "todo/t5", rows: ROWS });
  expect([...down.ids]).toEqual([2, 3, 4, 5]);
  // Adjusting the end before toggling elsewhere shrinks the run cleanly.
  const shrunk = selectionReducer(down, { type: "range", target: "todo/t3", rows: ROWS });
  expect([...shrunk.ids]).toEqual([2, 3]);
  // Reversing across the anchor walks upward from anchor.
  const up = selectionReducer(shrunk, { type: "range", target: "doing/t1", rows: ROWS });
  expect([...up.ids]).toEqual([2, 1]);
});

test("range preserves earlier disjoint picks and supports unselecting a range", () => {
  let state = selectionReducer(NO_SELECTION, { type: "toggle", id: 1, key: "doing/t1" });
  state = selectionReducer(state, { type: "toggle", id: 3, key: "todo/t3" });
  state = selectionReducer(state, { type: "range", target: "todo/t5", rows: ROWS });
  expect([...state.ids]).toEqual([1, 3, 4, 5]);
  // Unselecting row 5 then range-clicking row 4 removes both while keeping row 1 and 3.
  state = selectionReducer(state, { type: "toggle", id: 5, key: "todo/t5" });
  state = selectionReducer(state, { type: "range", target: "todo/t4", rows: ROWS });
  expect([...state.ids]).toEqual([1, 3]);
});

test("range falls back to focused row when no anchor exists, or selects the clicked row alone", () => {
  const fromFocus = selectionReducer(NO_SELECTION, {
    type: "range",
    target: "todo/t4",
    rows: ROWS,
    fallbackAnchor: "doing/t2",
  });
  expect([...fromFocus.ids]).toEqual([2, 3, 4]);
  const alone = selectionReducer(NO_SELECTION, { type: "range", target: "todo/t3", rows: ROWS });
  expect([...alone.ids]).toEqual([3]);
  expect(alone.anchor).toBe("todo/t3");
});

test("keep drops only the tasks the list no longer shows, and returns the same state when all stay", () => {
  let state = selectionReducer(NO_SELECTION, { type: "toggle", id: 1, key: "doing/t1" });
  state = selectionReducer(state, { type: "toggle", id: 2, key: "doing/t2" });
  state = selectionReducer(state, { type: "toggle", id: 3, key: "todo/t3" });
  const pruned = selectionReducer(state, { type: "keep", ids: new Set([1, 3, 9]) });
  expect([...pruned.ids]).toEqual([1, 3]);
  expect(selectionReducer(state, { type: "keep", ids: new Set([1, 2, 3, 4]) })).toBe(state);
});

test("clear empties it, and an empty selection stays the same object", () => {
  const one = selectionReducer(NO_SELECTION, { type: "toggle", id: 5, key: "todo/t5" });
  expect(selectionReducer(one, { type: "clear" }).ids.size).toBe(0);
  expect(selectionReducer(NO_SELECTION, { type: "clear" })).toBe(NO_SELECTION);
});

test("a task drawn under two tag bands is one id, toggled once for both", () => {
  // The rows `Exam/t8` and `Study/t8` both toggle id 8.
  const on = selectionReducer(NO_SELECTION, { type: "toggle", id: 8, key: "Exam/t8" });
  expect(on.ids.has(8)).toBe(true);
  expect(selectionReducer(on, { type: "toggle", id: 8, key: "Study/t8" }).ids.has(8)).toBe(false);
});
