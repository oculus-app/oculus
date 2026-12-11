import { suggestQuery, type Suggestion, type Vocabulary, type WordList } from "./suggest";

/**
 * The correction for `query`, only when searching it finds something:
 * `hasResultsFor` is the surface's own search, so a suggestion never leads
 * to an empty list.
 */
export async function resolveSuggestion(
  query: string,
  vocabulary: Vocabulary,
  english: WordList | null,
  hasResultsFor: (query: string) => boolean | Promise<boolean>,
): Promise<Suggestion | null> {
  const suggestion = suggestQuery(query, vocabulary, english);
  if (!suggestion) return null;
  return (await hasResultsFor(suggestion.query)) ? suggestion : null;
}
