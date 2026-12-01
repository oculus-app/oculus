import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { SideRow } from "@/lib/db/tutorSide";
import { sideKey, type SideChat, type SideContext } from "@/lib/harness/tutorSide";
import { createSideStore } from "@/stores/chat/sideStore";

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
});
afterEach(() => {
  Object.assign(globalThis, { localStorage: previous });
});

const q1: SideChat = { threadId: 1, anchor: 2, question: "q1" };
const q2: SideChat = { threadId: 1, anchor: 4, question: "q2" };
const context = {} as SideContext;
const box = { x: 10, y: 10, w: 360, h: 400 };

/** A store over a fake backend whose turns the test finishes by hand. */
function rig() {
  const rows: SideRow[] = [];
  const turns: { chat: SideChat; text: string | null; end: (reply: string | null | Error) => void }[] = [];
  const stopped: string[] = [];
  const save = (chat: SideChat, role: SideRow["role"], text: string) =>
    rows.push({ ...chat, id: rows.length + 1, role, text });
  const store = createSideStore({
    read: async () => [...rows],
    ask: (chat, _context, text) =>
      new Promise<boolean>((resolve, reject) => {
        if (text != null) save(chat, "student", text);
        turns.push({
          chat,
          text,
          end: (reply) => {
            if (reply instanceof Error) return reject(reply.message);
            if (reply != null) save(chat, "window", reply);
            resolve(reply != null);
          },
        });
      }),
    stop: async (chat) => void stopped.push(sideKey(chat)),
  });
  const chat = (of: SideChat) => store.getState().chats[sideKey(of)];
  const texts = (of: SideChat) => chat(of)?.messages.map((m) => m.text);
  return { store, rows, turns, stopped, chat, texts };
}

describe("a window's turns", () => {
  test("two windows answer separately", async () => {
    const { store, turns, chat, texts } = rig();
    const first = store.getState().ask(q1, context, "why?");
    const second = store.getState().ask(q2, context, "and this?");
    expect([chat(q1).busy, chat(q2).busy]).toEqual([true, true]);
    expect(texts(q1)).toEqual(["why?"]);
    turns[1].end("Two.");
    await second;
    expect(chat(q1).busy).toBe(true);
    expect(texts(q2)).toEqual(["and this?", "Two."]);
    turns[0].end("One.");
    await first;
    expect(texts(q1)).toEqual(["why?", "One."]);
    expect(chat(q1)).toMatchObject({ busy: false, stopped: false, error: null });
  });

  test("one at a time in a window", async () => {
    const { store, turns } = rig();
    void store.getState().ask(q1, context, "why?");
    await store.getState().ask(q1, context, "again?");
    await store.getState().ask(q2, context, "   ");
    expect(turns).toHaveLength(1);
  });

  test("a failure says why, keeps the message and can be asked again", async () => {
    const { store, turns, chat, texts } = rig();
    const sent = store.getState().ask(q1, context, "why?");
    turns[0].end(new Error("usage limit reached"));
    await sent;
    expect(chat(q1)).toMatchObject({ busy: false, error: "usage limit reached", draft: "" });
    const again = store.getState().ask(q1, context, null);
    expect(chat(q1)).toMatchObject({ busy: true, error: null });
    turns[1].end("Because.");
    await again;
    expect(texts(q1)).toEqual(["why?", "Because."]);
  });

  test("a stop leaves the message waiting, and the late answer settles nothing", async () => {
    const { store, turns, stopped, chat, texts } = rig();
    const sent = store.getState().ask(q1, context, "why?");
    await store.getState().stop(q1);
    expect(stopped).toEqual([sideKey(q1)]);
    expect(chat(q1)).toMatchObject({ busy: false, stopped: true });
    turns[0].end(null);
    await sent;
    expect(chat(q1)).toMatchObject({ busy: false, stopped: true, error: null });
    expect(texts(q1)).toEqual(["why?"]);
  });

  test("a reply that beat the stop still shows", async () => {
    const { store, turns, chat, texts } = rig();
    const sent = store.getState().ask(q1, context, "why?");
    await store.getState().stop(q1);
    turns[0].end("Because.");
    await sent;
    expect(chat(q1).stopped).toBe(false);
    expect(texts(q1)).toEqual(["why?", "Because."]);
  });

  test("words refused before they are saved go back to the box", async () => {
    const store = createSideStore({
      read: async () => [],
      ask: () => Promise.reject("that question is no longer in this chat"),
      stop: async () => {},
    });
    await store.getState().ask(q1, context, "why?");
    expect(store.getState().chats[sideKey(q1)]).toMatchObject({ messages: [], draft: "why?", busy: false });
  });
});

describe("the windows", () => {
  const open = (store: ReturnType<typeof rig>["store"], since: string) =>
    store.getState().open(1, { since, question: "q" }, box);
  const showing = (store: ReturnType<typeof rig>["store"]) =>
    (store.getState().windows[1] ?? []).filter((w) => !w.closing).map((w) => w.since);

  test("a second one replaces an unpinned window and joins a pinned one", () => {
    const { store } = rig();
    open(store, "2:0");
    open(store, "4:0");
    expect(showing(store)).toEqual(["4:0"]);
    store.getState().pin(1, "4:0");
    open(store, "6:0");
    expect(showing(store)).toEqual(["4:0", "6:0"]);
  });

  test("only pinned ones outlast the app, where they were left", () => {
    const { store } = rig();
    open(store, "2:0");
    store.getState().pin(1, "2:0");
    store.getState().place(1, "2:0", { ...box, x: 99 });
    open(store, "4:0");
    expect(rig().store.getState().windows[1]).toEqual([
      { since: "2:0", question: "q", box: { ...box, x: 99 }, pinned: true, z: 0 },
    ]);
    store.getState().close(1, "2:0");
    expect(rig().store.getState().windows[1]).toBeUndefined();
  });

  test("a press brings a window to the front", () => {
    const { store } = rig();
    open(store, "2:0");
    store.getState().pin(1, "2:0");
    open(store, "4:0");
    store.getState().front(1, "2:0");
    const [first, second] = store.getState().windows[1];
    expect(first.z).toBeGreaterThan(second.z);
  });

  test("a closed or replaced window is remembered where it was left, across relaunches", () => {
    const { store } = rig();
    open(store, "2:0");
    store.getState().place(1, "2:0", { ...box, x: 99, w: 300 });
    store.getState().close(1, "2:0");
    open(store, "4:0");
    open(store, "6:0");
    const places = rig().store.getState().places[1];
    expect(places["2:0"]).toEqual({ ...box, x: 99, w: 300 });
    expect(places["4:0"]).toEqual(box);
  });

  test("saved places that cannot be read are dropped", () => {
    storage.set("oculus.chatSidePlaces", JSON.stringify({ 1: { "2:0": { x: 1 }, "4:0": box }, 2: "no" }));
    expect(rig().store.getState().places).toEqual({ 1: { "4:0": box } });
    storage.set("oculus.chatSidePlaces", "{");
    expect(rig().store.getState().places).toEqual({});
  });

  test("saved windows that cannot be read are dropped", () => {
    storage.set("oculus.chatSideWindows", JSON.stringify({ 1: [{ since: "2:0" }, null], 2: "no" }));
    expect(rig().store.getState().windows).toEqual({});
    storage.set("oculus.chatSideWindows", "{");
    expect(rig().store.getState().windows).toEqual({});
  });
});
