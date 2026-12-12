import { create } from "zustand";

import { getSetting, setSetting } from "@/lib/db";
import {
  DEFAULT_LEARNING,
  defaultTarget,
  isLanguageCode,
  type LanguageCode,
} from "@/lib/translate/languages";

/** The two languages Settings → Translation keeps: the one the courses are
 *  taught in, and the student's own, which translations and code
 *  explanations are written in. */

const LEARNING_KEY = "translate_learning_language";
const TARGET_KEY = "translate_target_language";

interface TranslatePrefs {
  learning: LanguageCode;
  /** Null until chosen, when the Mac's language does not already stand in. */
  target: LanguageCode | null;
  loaded: boolean;
  load: () => Promise<void>;
  setLearning: (code: LanguageCode) => Promise<void>;
  setTarget: (code: LanguageCode) => Promise<void>;
}

/** What the stored values and the Mac's language make of the two languages. */
export function resolvePrefs(
  storedLearning: string | null,
  storedTarget: string | null,
  locale: string | undefined,
): { learning: LanguageCode; target: LanguageCode | null } {
  const learning = isLanguageCode(storedLearning) ? storedLearning : DEFAULT_LEARNING;
  const target = isLanguageCode(storedTarget) ? storedTarget : defaultTarget(locale, learning);
  return { learning, target };
}

export const useTranslatePrefs = create<TranslatePrefs>((set, get) => ({
  learning: DEFAULT_LEARNING,
  target: null,
  loaded: false,
  load: async () => {
    if (get().loaded) return;
    const [learning, target] = await Promise.all([getSetting(LEARNING_KEY), getSetting(TARGET_KEY)]);
    set({ ...resolvePrefs(learning, target, navigator.language), loaded: true });
  },
  setLearning: async (code) => {
    set({ learning: code });
    await setSetting(LEARNING_KEY, code);
  },
  setTarget: async (code) => {
    set({ target: code });
    await setSetting(TARGET_KEY, code);
  },
}));
