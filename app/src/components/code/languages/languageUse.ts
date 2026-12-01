import { create } from "zustand";

import { PICKER_LANGUAGES } from "./languages";
import { countUses, languagesIn, type LanguageUse, type LanguageUses } from "./order";

const KEY = "oculus.codeLanguageUses";
const LISTED = new Set(PICKER_LANGUAGES.map((l) => l.tag).filter(Boolean));

const isUse = (v: unknown): v is LanguageUse =>
  v != null &&
  typeof v === "object" &&
  Number.isFinite((v as LanguageUse).count) &&
  (v as LanguageUse).count > 0 &&
  Number.isFinite((v as LanguageUse).last);

/** The stored uses, keeping only the picker's languages' sound entries. */
function stored(): LanguageUses {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([tag, use]) => LISTED.has(tag) && isUse(use)));
  } catch {
    return {};
  }
}

/**
 * The code languages this student writes in, app-wide: per picker language,
 * how many sent messages held a fence in it and when the last did. In
 * localStorage, as `draftStore`'s small maps are; the language list puts
 * them first (`order.ts`).
 */
export const useLanguageUses = create<{ uses: LanguageUses }>(() => ({ uses: stored() }));

/** Called by a composer as it sends `text`: each picker language its fences
 *  are in is used once more. */
export function noteUsedLanguages(text: string): void {
  const tags = languagesIn(text);
  if (!tags.length) return;
  const uses = countUses(useLanguageUses.getState().uses, tags, Date.now());
  try {
    localStorage.setItem(KEY, JSON.stringify(uses));
  } catch {
    /* quota or private mode: the order still holds until the app closes */
  }
  useLanguageUses.setState({ uses });
}
