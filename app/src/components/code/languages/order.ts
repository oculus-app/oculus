import { fencedBlocks } from "@/lib/harness/codeDraft";
import { isCurrent, PICKER_LANGUAGES, resolveLanguage, searchLanguages, type PickerLanguage } from "./languages";

/**
 * The language list's order: what a student writes in comes first. A "use"
 * is a sent message holding a fence in that language; `languageUse.ts`
 * counts and keeps them. Pure.
 */

/** How often a language was used, and when last (ms). */
export interface LanguageUse {
  count: number;
  last: number;
}

/** Uses by picker tag; only the picker's languages, so it is never longer
 *  than the catalogue. */
export type LanguageUses = Record<string, LanguageUse>;

/** The picker's language a fence's info string names, or null for an
 *  untagged or plain fence and a language the picker does not list. A tag
 *  the grammar knows by another name (`py`) or one of the picker's own
 *  search words (`octave`) finds its entry. */
export function pickerLanguageOf(info: string): PickerLanguage | null {
  const tag = /\S*/.exec(info.trim())![0].toLowerCase();
  if (!tag) return null;
  const current = resolveLanguage(tag, "");
  const found = PICKER_LANGUAGES.find((l) => isCurrent(l, current)) ?? PICKER_LANGUAGES.find((l) => l.keywords.includes(tag));
  return found?.tag ? found : null;
}

/** The picker's languages a message's fences are in, each once. */
export function languagesIn(text: string): string[] {
  const tags = fencedBlocks(text).flatMap((b) => pickerLanguageOf(b.info)?.tag ?? []);
  return [...new Set(tags)];
}

/** `uses` with each of `tags` used once more at `now`. */
export function countUses(uses: LanguageUses, tags: readonly string[], now: number): LanguageUses {
  const next = { ...uses };
  for (const tag of tags) next[tag] = { count: (uses[tag]?.count ?? 0) + 1, last: now };
  return next;
}

/** Most used first; the one used more lately breaks a tie. */
const byUse = (uses: LanguageUses) => (a: PickerLanguage, b: PickerLanguage) =>
  (uses[b.tag]?.count ?? 0) - (uses[a.tag]?.count ?? 0) || (uses[b.tag]?.last ?? 0) - (uses[a.tag]?.last ?? 0);

/** The entry for the fence tag a block opens with: the picker's, else one
 *  named as a header names that tag. */
export function entryFor(tag: string): PickerLanguage {
  const current = resolveLanguage(tag, "");
  return PICKER_LANGUAGES.find((l) => isCurrent(l, current)) ?? { tag: current.tag, label: current.label, keywords: [] };
}

/**
 * The list's rows. With no query: `first` (the default, when given), then
 * the languages used, most used first, then the rest in the catalogue's
 * order, none twice. With a query: the matches, the used ones first.
 */
export function pickerRows(query: string, uses: LanguageUses, first?: PickerLanguage): PickerLanguage[] {
  const used = (l: PickerLanguage) => (uses[l.tag]?.count ?? 0) > 0;
  const matches = searchLanguages(query);
  const ordered = [...matches.filter(used).sort(byUse(uses)), ...matches.filter((l) => !used(l))];
  if (query.trim() || !first) return ordered;
  return [first, ...ordered.filter((l) => l.tag !== first.tag)];
}
