import { useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { mergeIconPreference, type IconPreference } from "@/lib/ui/iconPreferences";
import {
  assignAutoColors,
  iconKey,
  resolveAutoColor,
  resolveSubjectColor,
  type SubjectColorEntry,
} from "@/lib/ui/subjectColors";

export {
  AUTO_PALETTE,
  assignAutoColors,
  courseColor,
  iconKey,
  resolveAutoColor,
  resolveSubjectColor,
  type SubjectColorEntry,
} from "@/lib/ui/subjectColors";

interface SubjectIconState {
  prefs: Record<string, IconPreference>;
  /** Ephemeral term-distinct automatic colours, keyed by `iconKey`. */
  autoColors: Record<string, string>;
  setPref: (code: string, patch: Partial<IconPreference>) => void;
  clearPref: (code: string) => void;
  setSubjects: (subjects: readonly SubjectColorEntry[]) => void;
}

function sameRecord(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  return keysA.every((k) => a[k] === b[k]);
}

export const useSubjectIconStore = create<SubjectIconState>()(
  persist(
    (set) => ({
      prefs: {},
      autoColors: {},
      setPref: (code, patch) =>
        set((s) => {
          const key = iconKey(code);
          const merged = mergeIconPreference(s.prefs[key], patch);
          const next = { ...s.prefs };
          if (!merged) delete next[key];
          else next[key] = merged;
          return { prefs: next };
        }),
      clearPref: (code) =>
        set((s) => {
          const next = { ...s.prefs };
          delete next[iconKey(code)];
          return { prefs: next };
        }),
      setSubjects: (subjects) =>
        set((s) => {
          const next = assignAutoColors(subjects);
          return sameRecord(s.autoColors, next) ? s : { autoColors: next };
        }),
    }),
    {
      name: "oculus-subject-icons",
      partialize: (s) => ({ prefs: s.prefs }),
    },
  ),
);

/** Resolved icon colour for a subject code (or neutral grey for Personal). */
export function useSubjectColor(code: string | null | undefined): string {
  return useSubjectIconStore((s) =>
    resolveSubjectColor(code, s.prefs, s.autoColors),
  );
}

/** Automatic (un-overridden) colour for a subject code, used as picker default. */
export function useSubjectDefaultColor(code: string): string {
  return useSubjectIconStore((s) => resolveAutoColor(code, s.autoColors));
}

/** Map of subject id -> resolved icon colour, reacting to picks and term sync. */
export function useSubjectColors(
  subjects: readonly { id: number; code: string }[],
): Map<number, string> {
  const prefs = useSubjectIconStore((s) => s.prefs);
  const autoColors = useSubjectIconStore((s) => s.autoColors);
  return useMemo(
    () =>
      new Map(
        subjects.map((s) => [s.id, resolveSubjectColor(s.code, prefs, autoColors)]),
      ),
    [subjects, prefs, autoColors],
  );
}
