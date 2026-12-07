import { expect, test } from "bun:test";
import { NO_SELECTION, selectionReducer } from "@/components/projects/lists/selection";

test("toggle adds a task id and removes it again", () => {
  const one = selectionReducer(NO_SELECTION, { type: "toggle", id: 4 });
  expect([...one]).toEqual([4]);
  const two = selectionReducer(one, { type: "toggle", id: 7 });
  expect([...two]).toEqual([4, 7]);
  expect([...selectionReducer(two, { type: "toggle", id: 4 })]).toEqual([7]);
});

test("keep drops only the tasks the list no longer shows, and returns the same set when all stay", () => {
  const state = new Set([1, 2, 3]);
  expect([...selectionReducer(state, { type: "keep", ids: new Set([1, 3, 9]) })]).toEqual([1, 3]);
  expect(selectionReducer(state, { type: "keep", ids: new Set([1, 2, 3, 4]) })).toBe(state);
});

test("clear empties it, and an empty selection stays the same object", () => {
  expect(selectionReducer(new Set([5]), { type: "clear" }).size).toBe(0);
  expect(selectionReducer(NO_SELECTION, { type: "clear" })).toBe(NO_SELECTION);
});

test("a task drawn under two tag bands is one id, toggled once for both", () => {
  // The rows `Exam/t8` and `Study/t8` both toggle id 8.
  const on = selectionReducer(NO_SELECTION, { type: "toggle", id: 8 });
  expect(on.has(8)).toBe(true);
  expect(selectionReducer(on, { type: "toggle", id: 8 }).has(8)).toBe(false);
});
