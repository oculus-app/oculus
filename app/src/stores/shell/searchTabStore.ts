import { create } from "zustand";

/** Bumped each time the rail's glass icon asks for the Search tab, so a tab
 *  already in front still puts the caret back in its field. */
export const useSearchFocus = create<{ seq: number; bump: () => void }>((set) => ({
  seq: 0,
  bump: () => set((s) => ({ seq: s.seq + 1 })),
}));
