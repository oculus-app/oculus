import { create } from "zustand";

import { getSideMessages, type SideRow } from "@/lib/db/tutorSide";
import { harnessSideAsk, harnessSideStop } from "@/lib/harness/commands";
import { sideKey, type Box, type SideChat, type SideContext, type SideMessage, type SideSelection } from "@/lib/harness/tutorSide";
import { POPUP_EXIT_MS } from "@/hooks/ui/usePresence";

/** One question's saved chat, and what its window is doing. */
export interface SideState {
  messages: SideMessage[];
  /** Words a refused send hands back, for the window's box to take. */
  draft: string;
  /** A reply is on its way. */
  busy: boolean;
  /** The student stopped the last one. */
  stopped: boolean;
  /** Why the last one failed. */
  error: string | null;
}

export const NO_SIDE: SideState = { messages: [], draft: "", busy: false, stopped: false, error: null };

export interface SideWin {
  /** The question's `since`, and its id, which names its saved chat. */
  since: string;
  question: string;
  box: Box;
  pinned: boolean;
  /** Higher is in front. */
  z: number;
  /** Drawing its exit. */
  closing?: boolean;
}

export interface SideDeps {
  read: (threadId: number) => Promise<SideRow[]>;
  ask: (chat: SideChat, context: SideContext, text: string | null, selection: SideSelection | null) => Promise<boolean>;
  stop: (chat: SideChat) => Promise<void>;
}

interface Store {
  /** By `sideKey`. */
  chats: Record<string, SideState>;
  /** Each thread's open windows. Only pinned ones outlast the app. */
  windows: Record<number, SideWin[]>;
  /** Where each question's window last was, which it reopens at. Outlasts
   *  the app, closed windows' included. */
  places: Places;
  /** By `sideKey`: the agent, model and level a window picked in its
   *  settings, which its turns run on. None is the chat's. */
  selections: Record<string, SideSelection>;
  /** Read a thread's saved chats. */
  load: (threadId: number) => Promise<void>;
  /** Open a question's window at `box`, in place of any unpinned one. */
  open: (threadId: number, of: Pick<SideWin, "since" | "question">, box: Box) => void;
  close: (threadId: number, since: string) => void;
  pin: (threadId: number, since: string) => void;
  place: (threadId: number, since: string, box: Box) => void;
  front: (threadId: number, since: string) => void;
  setDraft: (chat: SideChat, draft: string) => void;
  select: (chat: SideChat, selection: SideSelection) => void;
  /** Send `text`, or with null ask the unanswered message again, on the
   *  window's selection. */
  ask: (chat: SideChat, context: SideContext, text: string | null) => Promise<void>;
  stop: (chat: SideChat) => Promise<void>;
}

const KEY = "oculus.chatSideWindows";
const PLACES_KEY = "oculus.chatSidePlaces";

/** By thread, then by a question's `since`: where its window last was. */
type Places = Record<number, Record<string, Box>>;

const isBox = (b: unknown): b is Box =>
  !!b && typeof b === "object" && ["x", "y", "w", "h"].every((k) => Number.isFinite((b as Record<string, unknown>)[k]));

/** The pinned windows as saved: any entry that cannot be read is dropped. */
function saved(): Record<number, SideWin[]> {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    const out: Record<number, SideWin[]> = {};
    for (const [thread, list] of Object.entries(stored ?? {})) {
      if (!Array.isArray(list)) continue;
      const windows = list.flatMap((w: Partial<SideWin>, i) =>
        typeof w?.since === "string" && typeof w.question === "string" && isBox(w.box)
          ? [{ since: w.since, question: w.question, box: w.box, pinned: true, z: i }]
          : [],
      );
      if (windows.length) out[Number(thread)] = windows;
    }
    return out;
  } catch {
    return {};
  }
}

function save(windows: Record<number, SideWin[]>): void {
  const pinned = Object.entries(windows).flatMap(([thread, list]) => {
    const kept = list
      .filter((w) => w.pinned && !w.closing)
      .sort((a, b) => a.z - b.z)
      .map(({ since, question, box }) => ({ since, question, box }));
    return kept.length ? [[thread, kept]] : [];
  });
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(pinned)));
  } catch {
    // Storage full or off: the windows still work until the app closes.
  }
}

/** The saved places: any that cannot be read is dropped. */
function savedPlaces(): Places {
  try {
    const stored = JSON.parse(localStorage.getItem(PLACES_KEY) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(stored ?? {}).flatMap(([thread, places]) => {
        if (!places || typeof places !== "object") return [];
        const kept = Object.entries(places).filter((e): e is [string, Box] => isBox(e[1]));
        return kept.length ? [[thread, Object.fromEntries(kept)]] : [];
      }),
    );
  } catch {
    return {};
  }
}

function savePlaces(places: Places): void {
  try {
    localStorage.setItem(PLACES_KEY, JSON.stringify(places));
  } catch {
    // Storage full or off: places are kept until the app closes.
  }
}

const top = (list: SideWin[]) => list.reduce((n, w) => Math.max(n, w.z), 0);

export function createSideStore(deps: SideDeps) {
  /** Counts each chat's sends and stops, so a superseded one settles nothing. */
  const turns = new Map<string, number>();
  const next = (key: string) => {
    const n = (turns.get(key) ?? 0) + 1;
    turns.set(key, n);
    return n;
  };

  return create<Store>((set, get) => {
    const patch = (key: string, change: (chat: SideState) => Partial<SideState>) =>
      set((s) => {
        const chat = s.chats[key] ?? NO_SIDE;
        return { chats: { ...s.chats, [key]: { ...chat, ...change(chat) } } };
      });
    const arrange = (threadId: number, change: (list: SideWin[]) => SideWin[]) => {
      set((s) => {
        const list = change(s.windows[threadId] ?? []);
        const here = { ...s.places[threadId], ...Object.fromEntries(list.map((w) => [w.since, w.box])) };
        return { windows: { ...s.windows, [threadId]: list }, places: { ...s.places, [threadId]: here } };
      });
      save(get().windows);
      savePlaces(get().places);
    };
    const edit = (threadId: number, since: string, change: (w: SideWin) => SideWin) =>
      arrange(threadId, (list) => list.map((w) => (w.since === since ? change(w) : w)));
    /** Take the closing windows off once their exit has drawn. */
    const sweep = (threadId: number) =>
      setTimeout(() => arrange(threadId, (list) => list.filter((w) => !w.closing)), POPUP_EXIT_MS);
    const mine = (rows: SideRow[], key: string): SideMessage[] =>
      rows.filter((r) => sideKey(r) === key).map(({ id, role, text }) => ({ id, role, text }));
    const read = async (threadId: number) => {
      try {
        return await deps.read(threadId);
      } catch (e) {
        console.error("read side windows failed", e);
        return null;
      }
    };

    return {
      chats: {},
      windows: saved(),
      places: savedPlaces(),
      selections: {},
      load: async (threadId) => {
        const before = new Map(turns);
        const rows = await read(threadId);
        if (!rows) return;
        for (const key of new Set(rows.map(sideKey))) {
          // A send since the read began knows better.
          if (!get().chats[key]?.busy && turns.get(key) === before.get(key)) {
            patch(key, () => ({ messages: mine(rows, key) }));
          }
        }
      },
      open: (threadId, { since, question }, box) => {
        arrange(threadId, (list) => {
          const others = list.filter((w) => w.since !== since).map((w) => (w.pinned ? w : { ...w, closing: true }));
          return [...others, { since, question, box, pinned: false, z: top(list) + 1 }];
        });
        sweep(threadId);
      },
      close: (threadId, since) => {
        edit(threadId, since, (w) => ({ ...w, closing: true }));
        sweep(threadId);
      },
      pin: (threadId, since) => edit(threadId, since, (w) => ({ ...w, pinned: !w.pinned })),
      place: (threadId, since, box) => edit(threadId, since, (w) => ({ ...w, box })),
      front: (threadId, since) => {
        const list = get().windows[threadId] ?? [];
        const w = list.find((x) => x.since === since);
        if (w && w.z < top(list)) edit(threadId, since, (x) => ({ ...x, z: top(list) + 1 }));
      },
      setDraft: (chat, draft) => patch(sideKey(chat), () => ({ draft })),
      select: (chat, selection) => set((s) => ({ selections: { ...s.selections, [sideKey(chat)]: selection } })),
      ask: async (chat, context, text) => {
        const key = sideKey(chat);
        const words = text?.trim() ?? null;
        if (get().chats[key]?.busy || words === "") return;
        const turn = next(key);
        patch(key, (c) => ({
          busy: true,
          stopped: false,
          error: null,
          ...(words != null && { draft: "", messages: [...c.messages, { id: -turn, role: "student" as const, text: words }] }),
        }));
        let answered = false;
        let error: string | null = null;
        try {
          answered = await deps.ask(chat, context, words, get().selections[key] ?? null);
        } catch (e) {
          error = String(e);
        }
        const rows = await read(chat.threadId);
        const messages = rows && mine(rows, key);
        if (turns.get(key) !== turn) {
          // Stopped or sent over. A reply that beat the Stop still shows.
          if (messages && !get().chats[key]?.busy) {
            patch(key, (c) => ({ messages, stopped: c.stopped && !answered }));
          }
          return;
        }
        patch(key, (c) => {
          // Refused before it was saved: the words go back to the box.
          const lost = words != null && !!messages && !messages.some((m) => m.role === "student" && m.text === words);
          return {
            busy: false,
            error,
            stopped: !error && !answered,
            ...(messages && { messages }),
            ...(lost && !c.draft && { draft: words }),
          };
        });
      },
      stop: async (chat) => {
        const key = sideKey(chat);
        if (!get().chats[key]?.busy) return;
        next(key);
        patch(key, () => ({ busy: false, stopped: true }));
        try {
          await deps.stop(chat);
        } catch (e) {
          console.error("stop side window failed", e);
        }
      },
    };
  });
}

/** The `?` windows and their chats, shared by every view of a thread. */
export const useSideStore = createSideStore({ read: getSideMessages, ask: harnessSideAsk, stop: harnessSideStop });
