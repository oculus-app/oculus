import { useEffect, useState } from "react";
import { resolveSuggestion } from "@/lib/search/didYouMean";
import { loadEnglishWords } from "@/lib/search/englishWords";
import type { Suggestion, Vocabulary, WordList } from "@/lib/search/suggest";

/** After the last keystroke: the suggestion is for the query that was typed,
 *  not for each letter on the way. */
const SETTLE_MS = 250;

/** The shortest word that can be corrected (`suggest.ts`). */
const MIN_WORD = 4;

/** The common English words, read once a query is long enough to need them. */
function useEnglishWords(needed: boolean): WordList | null {
  const [words, setWords] = useState<WordList | null>(null);
  useEffect(() => {
    if (!needed || words) return;
    let live = true;
    loadEnglishWords()
      .then((w) => live && setWords(w))
      .catch((e) => console.error("[oculus] english words", e));
    return () => {
      live = false;
    };
  }, [needed, words]);
  return words;
}

/**
 * The query's correction, for `DidYouMean`: computed from the query once it
 * has settled, and offered only when `hasResultsFor` says the corrected query
 * finds something. It is null as soon as the query changes again, so a stale
 * line is never taken. Any search field can use it; `hasResultsFor` must be
 * stable (a `useCallback`), as a new one searches again.
 */
export function useDidYouMean(
  query: string,
  vocabulary: Vocabulary | null | undefined,
  hasResultsFor: (query: string) => boolean | Promise<boolean>,
  { enabled = true }: { enabled?: boolean } = {},
): Suggestion | null {
  const [found, setFound] = useState<{ query: string; suggestion: Suggestion | null } | null>(null);
  const english = useEnglishWords(enabled && query.trim().length >= MIN_WORD);

  useEffect(() => {
    if (!enabled || !vocabulary || query.trim().length < MIN_WORD) return;
    let live = true;
    const timer = setTimeout(() => {
      resolveSuggestion(query, vocabulary, english, hasResultsFor)
        .then((suggestion) => live && setFound({ query, suggestion }))
        .catch((e) => console.error("[oculus] did you mean", e));
    }, SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, vocabulary, english, hasResultsFor, enabled]);

  return enabled && found?.query === query ? found.suggestion : null;
}
