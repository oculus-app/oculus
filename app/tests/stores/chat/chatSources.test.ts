import { afterEach, beforeEach, expect, test } from "bun:test";
import type { ChatSources } from "@/lib/harness/types";
import { newChatKey, storedSources, useDraftStore } from "@/stores/chat/draftStore";
import { createSourcesStore } from "@/stores/chat/sourcesStore";

const previous = (globalThis as { localStorage?: Storage }).localStorage;
let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    },
  });
  useDraftStore.setState({ drafts: {}, pastes: {}, shelves: {}, newChats: {}, scopes: {}, tutorModes: {}, sources: {} });
});
afterEach(() => {
  Object.assign(globalThis, { localStorage: previous });
});

const state = () => useDraftStore.getState();
const picked: ChatSources = { setting: "only", items: [{ fileId: 5, path: "courses/A/L05.pdf" }] };

test("a new chat's sources are kept for the next launch, and nothing picked is no entry", () => {
  const key = newChatKey(state().openNewChat());
  state().setSources(key, picked);
  expect(storedSources()).toEqual({ [key]: picked });
  // The list outlives a return to the whole subject.
  state().setSources(key, { ...picked, setting: "subject" });
  expect(storedSources()[key]?.items).toHaveLength(1);
  state().setSources(key, { setting: "subject", items: [] });
  expect(storedSources()).toEqual({});
});

test("another subject empties the list and keeps the setting", () => {
  const key = newChatKey(state().openNewChat());
  state().setScope(key, 1);
  state().setSources(key, picked);
  state().setScope(key, 1);
  expect(state().sources[key]).toEqual(picked);
  state().setScope(key, "general");
  expect(state().sources[key]).toEqual({ setting: "only", items: [] });
});

test("an empty or discarded new chat starts again on the whole subject", () => {
  const id = state().openNewChat();
  state().setSources(newChatKey(id), picked);
  expect(state().emptyNewChat()).toBe(id);
  expect(state().sources[newChatKey(id)]).toBeUndefined();
  state().setSources(newChatKey(id), picked);
  state().dropNewChat(id);
  expect(storedSources()).toEqual({});
});

test("damaged stored sources are dropped on load", () => {
  storage.set(
    "oculus.chatSources",
    JSON.stringify({ a: picked, b: { setting: "all", items: [] }, c: { setting: "only" }, d: { setting: "only", items: [{ fileId: "5", path: "x" }] } }),
  );
  expect(storedSources()).toEqual({ a: picked });
});

test("a read that started before a newer save is dropped", async () => {
  let answer!: (sources: ChatSources) => void;
  const store = createSourcesStore(() => new Promise((resolve) => (answer = resolve)));
  const reading = store.getState().load(1);
  store.getState().set(1, picked);
  answer({ setting: "subject", items: [] });
  await reading;
  expect(store.getState().byThread[1]).toEqual(picked);
  const again = store.getState().load(1);
  answer({ setting: "focus", items: [] });
  await again;
  expect(store.getState().byThread[1]?.setting).toBe("focus");
});
