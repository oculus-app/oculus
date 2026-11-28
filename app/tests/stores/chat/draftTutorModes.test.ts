import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  newChatKey,
  startingTypes,
  storedLastTutorTypes,
  storedTutorModes,
  storedTutorTypes,
  useDraftStore,
} from "@/stores/chat/draftStore";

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
  useDraftStore.setState({ drafts: {}, pastes: {}, shelves: {}, newChats: {}, tutorModes: {}, tutorTypes: {}, lastTutorTypes: [] });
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

test("a new chat starts with the last question types picked, Suggested at first", () => {
  const first = newChatKey(state().openNewChat());
  expect(startingTypes(state(), first)).toEqual([]);
  state().setTutorTypes(null, ["code"]);
  expect(startingTypes(state(), first)).toEqual(["code"]);
  expect(storedLastTutorTypes()).toEqual(["code"]);
});

test("a new chat keeps its own pick while another changes the last one", () => {
  const id = state().openNewChat();
  state().setDraft(newChatKey(id), "drill me");
  state().setTutorTypes(newChatKey(id), []);
  const next = newChatKey(state().emptyNewChat());
  state().setTutorTypes(next, ["numeric"]);
  expect(startingTypes(state(), newChatKey(id))).toEqual([]);
  expect(storedTutorTypes()).toEqual({ [newChatKey(id)]: [], [next]: ["numeric"] });
  state().dropNewChat(id);
  expect(storedTutorTypes()).toEqual({ [next]: ["numeric"] });
});

test("an empty new chat taken again follows the last pick", () => {
  const id = state().openNewChat();
  state().setTutorTypes(newChatKey(id), ["code"]);
  state().setTutorTypes(null, ["short"]);
  expect(state().emptyNewChat()).toBe(id);
  expect(startingTypes(state(), newChatKey(id))).toEqual(["short"]);
});

test("damaged stored question types are dropped on load", () => {
  storage.set("oculus.chatLastTutorTypes", JSON.stringify(["code", "essay"]));
  storage.set("oculus.chatTutorTypes", JSON.stringify({ a: ["code", "essay"], b: "code", c: [1] }));
  expect(storedLastTutorTypes()).toEqual(["code"]);
  expect(storedTutorTypes()).toEqual({ a: ["code"] });
  storage.set("oculus.chatLastTutorTypes", "{oops");
  expect(storedLastTutorTypes()).toEqual([]);
});
