/**
 * The languages the two pickers in Settings → Translation offer, as BCP 47
 * codes, named in English for the model and the list, and in their own
 * words as a hint. The Mac's language seeds the target.
 */

export const LANGUAGE_CODES = [
  "af", "sq", "am", "ar", "hy", "az", "eu", "be", "bn", "bs", "bg", "my", "ca", "zh-Hans", "zh-Hant",
  "hr", "cs", "da", "nl", "en", "et", "fil", "fi", "fr", "gl", "ka", "de", "el", "gu", "he", "hi",
  "hu", "is", "id", "ga", "it", "ja", "kn", "kk", "km", "ko", "lo", "lv", "lt", "mk", "ms", "ml",
  "mr", "mn", "ne", "nb", "fa", "pl", "pt-BR", "pt-PT", "pa", "ro", "ru", "sr", "si", "sk", "sl",
  "es", "sw", "sv", "ta", "te", "th", "tr", "uk", "ur", "uz", "vi", "cy", "zu",
] as const;

export type LanguageCode = (typeof LANGUAGE_CODES)[number];

export const DEFAULT_LEARNING: LanguageCode = "en";

export function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === "string" && (LANGUAGE_CODES as readonly string[]).includes(value);
}

function display(code: string, locale: string): string | null {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? null;
  } catch {
    return null;
  }
}

/** The English name, which the model is told and the list is searched by. */
export function languageName(code: string): string {
  return display(code, "en") ?? code;
}

/** The language in its own words, or null when it reads the same as the name. */
export function nativeName(code: string): string | null {
  const own = display(code, code);
  return own && own !== languageName(code) ? own : null;
}

/** The supported code a locale such as `vi-VN` or `zh-Hant-TW` points at, or
 *  null. A region only picks between the variants the list distinguishes. */
export function codeFromLocale(locale: string | undefined | null): LanguageCode | null {
  if (!locale) return null;
  const parts = locale.replace(/_/g, "-").split("-");
  const base = parts[0].toLowerCase();
  const rest = parts.slice(1).map((p) => p.toLowerCase());
  if (base === "zh") {
    const traditional = rest.includes("hant") || (!rest.includes("hans") && rest.some((r) => ["tw", "hk", "mo"].includes(r)));
    return traditional ? "zh-Hant" : "zh-Hans";
  }
  if (base === "pt") return rest.includes("pt") ? "pt-PT" : "pt-BR";
  if (base === "nn" || base === "no") return "nb";
  if (base === "tl") return "fil";
  return isLanguageCode(base) ? base : null;
}

/** The target a fresh install starts with: the Mac's language, unless it is
 *  the language the courses are taught in, where a translation has no use. */
export function defaultTarget(locale: string | undefined | null, learning: string): LanguageCode | null {
  const code = codeFromLocale(locale);
  return code && code !== learning ? code : null;
}
