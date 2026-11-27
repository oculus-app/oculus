import { afterEach, beforeEach, expect, test } from "bun:test";
import { newChatKey, storedTutorModes, useDraftStore } from "@/stores/chat/draftStore";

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
  useDraftStore.setState({ drafts: {}, pastes: {}, shelves: {}, newChats: {}, tutorModes: {} });
});
afterEach(() => {
  Object.assign(globalThis, { localStorage: previous });
});

const state = () => useDraftStore.getState();

test("a new chat's mode is kept for the next launch, and Chat is no entry", () => {
  const key = newChatKey(state().openNewChat());
  expect(state().tutorModes[key]).toBeUndefined();
  state().setTutorMode(key, "learn");
  expect(storedTutorModes()).toEqual({ [key]: "learn" });
  state().setTutorMode(key, "chat");
  expect(storedTutorModes()).toEqual({});
});

test("an empty new chat taken again starts in Chat", () => {
  const id = state().openNewChat();
  state().setTutorMode(newChatKey(id), "practice");
  expect(state().emptyNewChat()).toBe(id);
  expect(state().tutorModes[newChatKey(id)]).toBeUndefined();
});

test("a new chat holding words keeps its mode, and another starts in Chat", () => {
  const id = state().openNewChat();
  state().setTutorMode(newChatKey(id), "learn");
  state().setDraft(newChatKey(id), "teach me limits");
  const next = state().emptyNewChat();
  expect(next).not.toBe(id);
  expect(state().tutorModes[newChatKey(next)]).toBeUndefined();
  expect(state().tutorModes[newChatKey(id)]).toBe("learn");
  state().dropNewChat(id);
  expect(storedTutorModes()).toEqual({});
});

test("damaged stored modes are dropped on load", () => {
  storage.set("oculus.chatTutorModes", JSON.stringify({ a: "learn", b: "chat", c: "drill", d: 2, e: "practice" }));
  expect(storedTutorModes()).toEqual({ a: "learn", e: "practice" });
});
