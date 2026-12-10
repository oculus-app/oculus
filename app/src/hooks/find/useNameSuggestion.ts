import { useEffect, useMemo } from "react";
import { vocabularyFromText, type Suggestion } from "@/lib/search/suggest";
import { useDidYouMean } from "./useDidYouMean";

/** Tells the Search page the correction its mode is showing, so Tab in the
 *  field takes it; null again when the mode goes away. */
export function useReportSuggestion(suggestion: Suggestion | null, report?: (s: Suggestion | null) => void) {
  useEffect(() => report?.(suggestion), [suggestion, report]);
  useEffect(() => () => report?.(null), [report]);
}

/**
 * "Did you mean" for a search over names (the Types pages): the words are
 * those of `names`, every one counted (a title is said once), matched as
 * substrings as the lists match. `hasResultsFor` must be stable.
 */
export function useNameSuggestion(
  query: string,
  names: readonly string[],
  hasResultsFor: (query: string) => boolean,
  report?: (s: Suggestion | null) => void,
): Suggestion | null {
  const vocabulary = useMemo(() => vocabularyFromText(names, { minCount: 1, substring: true }), [names]);
  const suggestion = useDidYouMean(query, vocabulary, hasResultsFor);
  useReportSuggestion(suggestion, report);
  return suggestion;
}
