import { useEffect, useRef, useState } from "react";
import { SEARCH_PAUSE_MS, harnessSkillsSearch, searchQuery, type SkillSearchResult } from "@/lib/harness/skillSearch";

export type SkillSearch =
  | { kind: "idle" }
  | { kind: "loading"; query: string; results: SkillSearchResult[] | null }
  | { kind: "done"; query: string; results: SkillSearchResult[] }
  | { kind: "failed"; query: string };

/**
 * skills.sh results for the link field's text, once typing pauses for
 * `SEARCH_PAUSE_MS`. Text that reads as a link sends nothing. The newest
 * query wins: an answer to an older one is dropped. While a new query runs,
 * the last results stay up rather than blinking away.
 */
export function useSkillSearch(text: string): SkillSearch {
  const query = searchQuery(text);
  const [state, setState] = useState<SkillSearch>({ kind: "idle" });
  const latest = useRef(0);

  useEffect(() => {
    const ticket = ++latest.current;
    if (!query) {
      setState({ kind: "idle" });
      return;
    }
    setState((prev) => ({
      kind: "loading",
      query,
      results: prev.kind === "done" || prev.kind === "loading" ? (prev.results ?? null) : null,
    }));
    const timer = setTimeout(() => {
      harnessSkillsSearch(query).then(
        ({ results }) => {
          if (ticket === latest.current) setState({ kind: "done", query, results: Array.isArray(results) ? results : [] });
        },
        () => {
          if (ticket === latest.current) setState({ kind: "failed", query });
        },
      );
    }, SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  return state;
}
