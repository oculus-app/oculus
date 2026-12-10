import { create } from "zustand";
import type { SourceId } from "@/lib/search/courseContent";
import { ALL_SOURCES, toggleSource } from "@/lib/search/contentSources";

/** The Course content boxes that are ticked, kept for the session (not saved
 *  to disk): every Search tab shares them. */
export const useSearchSources = create<{ ticked: SourceId[]; toggle: (id: SourceId) => void }>((set) => ({
  ticked: [...ALL_SOURCES],
  toggle: (id) => set((s) => ({ ticked: toggleSource(s.ticked, id) })),
}));
