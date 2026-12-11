import { create } from "zustand";
import { getSetting, setSetting } from "@/lib/db";

/** The `settings` row Show me is kept in: `on`, else off. Rust reads it for a
 *  run whose send did not carry the switch (`harness/app/show_me.rs`). */
export const SHOW_ME_KEY = "chat.showMe";

/** What a stored value means: only `on` is on, so a new install is off. */
export const showMeFrom = (stored: string | null): boolean => stored === "on";

/**
 * Show me: whether chat answers show the slide and lecture clips they rest on
 * (docs/harness.md, "Show me is the student's switch"). One switch for the
 * whole app, saved the moment it is flipped; every composer shows the same
 * one. Each send carries the value it had (`showMe` in `SendOptions`), so a
 * flip applies from the next message and never redraws a past one.
 */
interface ShowMeState {
  on: boolean;
  /** The saved value has been read; until then a send leaves `showMe` out
   *  and Rust reads the row itself. */
  loaded: boolean;
  load: () => Promise<void>;
  set: (on: boolean) => Promise<void>;
}

export const useShowMe = create<ShowMeState>((set, get) => ({
  on: false,
  loaded: false,
  load: async () => {
    if (get().loaded) return;
    const stored = await getSetting(SHOW_ME_KEY).catch(() => null);
    // A flip while the read was out is newer.
    set((s) => (s.loaded ? s : { on: showMeFrom(stored), loaded: true }));
  },
  set: async (on) => {
    set({ on, loaded: true });
    await setSetting(SHOW_ME_KEY, on ? "on" : "off").catch((e) => console.error("saving Show me failed", e));
  },
}));

/** The value a send carries: the switch once it is known, else nothing. */
export function sentShowMe(): boolean | undefined {
  const s = useShowMe.getState();
  return s.loaded ? s.on : undefined;
}
