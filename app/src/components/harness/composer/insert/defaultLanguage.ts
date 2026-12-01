/** Why a code block opens in a language: the open question's, or the one the
 *  student last picked in this chat; null for neither (plain text). */
export type LanguageWhy = "question" | "last" | null;

/** The muted word beside the default language's row. */
export function whyLabel(why: LanguageWhy): string {
  return why === "question" ? "This question" : why === "last" ? "Last used" : "Default";
}
