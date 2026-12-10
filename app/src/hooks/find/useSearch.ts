import { useEffect, useRef, useState } from "react";
import { runSearch, type SearchOptions, type SearchSection } from "@/lib/search";

/**
 * A search field's results, shared by ⌘K and the new-tab page. The token check
 * stops a slow, out-of-order result for an older search from landing; the
 * debounce keeps `searchPageText`'s per-search scan from running per letter.
 * `filters` and `draft` must be stable (state or memo), or every render searches.
 */
const DEBOUNCE_MS = 80;

export function useSearch(query: string, options: SearchOptions): SearchSection[] {
  return useSearchFor(query, options).sections;
}

/** `useSearch` that also says which query its sections answer, so a field can
 *  keep its previous view until the first results for new text arrive. */
export function useSearchFor(
  query: string,
  options: SearchOptions,
): { sections: SearchSection[]; query: string } {
  const [found, setFound] = useState<{ sections: SearchSection[]; query: string }>({ sections: [], query: "" });
  const latest = useRef<symbol>(undefined);
  const { subjects, current, noWeb, filters, offerFilters, draft } = options;

  useEffect(() => {
    // Per run, not per query: a chip changes the results, not the text.
    const token = Symbol();
    latest.current = token;
    const timer = setTimeout(() => {
      runSearch(query, { subjects, current, noWeb, filters, offerFilters, draft })
        .then((s) => {
          if (latest.current === token) setFound({ sections: s, query });
        })
        .catch((e) => console.error("[oculus] search", e));
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, subjects, current, noWeb, filters, offerFilters, draft]);

  return found;
}
