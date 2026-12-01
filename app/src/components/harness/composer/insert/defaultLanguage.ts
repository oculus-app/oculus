import { isCurrent, PICKER_LANGUAGES, resolveLanguage, type PickerLanguage } from "@/components/code/languages/languages";

/** Why a code block opens in a language: the open question's, or the one the
 *  student last picked in this chat; null for neither (plain text). */
export type LanguageWhy = "question" | "last" | null;

/** The muted word beside the default language's row. */
export function whyLabel(why: LanguageWhy): string {
  return why === "question" ? "This question" : why === "last" ? "Last used" : "Default";
}

/** The + menu's languages: the default (`tag`, the language three typed
 *  backticks open with) first, then the picker's others in their order. A tag
 *  the picker does not list still comes first, by the name a header gives it. */
export function languageRows(tag: string): { first: PickerLanguage; rest: PickerLanguage[] } {
  const current = resolveLanguage(tag, "");
  const listed = PICKER_LANGUAGES.find((l) => isCurrent(l, current));
  const first = listed ?? { tag: current.tag, label: current.label, keywords: [] };
  return { first, rest: PICKER_LANGUAGES.filter((l) => l !== listed) };
}
