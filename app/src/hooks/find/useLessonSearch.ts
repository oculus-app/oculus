import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useDidYouMean } from "@/hooks/find/useDidYouMean";
import { listSyncedMarkdown, type DbFile } from "@/lib/db";
import { buildLessonDocs, lessonResults, searchLessonDocs, type LessonDoc } from "@/lib/ed/lessonSearch";
import { queryWords } from "@/lib/ed/threads";
import { readSyncedText } from "@/lib/search/syncedText";
import { vocabularyFromText } from "@/lib/search/suggest";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A subject's lessons with every slide's text, read once a query is typed and
 *  again when a sync changes the files. A failed read is `error`, not no lessons. */
function useLessonDocs(subjectId: number, files: DbFile[], enabled: boolean) {
  const [state, setState] = useState<{ docs: LessonDoc[]; unreadable: number; error: string | null } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    (async () => {
      try {
        const { read, unreadable } = await readSyncedText(await listSyncedMarkdown("lessons", subjectId));
        if (live) setState({ docs: buildLessonDocs(read), unreadable, error: null });
      } catch (e) {
        if (live) setState({ docs: [], unreadable: 0, error: messageOf(e) });
      }
    })();
    return () => {
      live = false;
    };
  }, [subjectId, files, enabled]);
  return state;
}

/**
 * The Lessons tab's search: `query` matched, every word, against the subject's
 * lessons through `lessonSearch.ts` (the code Course content uses), with a
 * "did you mean" for a misspelt word. Lessons are read on the first query.
 */
export function useLessonSearch(subjectId: number, files: DbFile[], query: string) {
  const settled = useDeferredValue(query);
  const words = useMemo(() => queryWords(settled), [settled]);
  const active = queryWords(query).length > 0;
  const [asked, setAsked] = useState(false);
  if (!asked && active) setAsked(true);
  const loaded = useLessonDocs(subjectId, files, asked);
  const docs = loaded?.docs ?? null;
  const rows = useMemo(() => (docs ? lessonResults(docs, settled) : []), [docs, settled]);
  const vocabulary = useMemo(
    () => (docs && query.trim().length >= 4 ? vocabularyFromText(docs.map((d) => d.searchText), { substring: true }) : null),
    [docs, query],
  );
  const hasResultsFor = useCallback(
    (corrected: string) => (docs ? searchLessonDocs(docs, corrected).length > 0 : false),
    [docs],
  );
  const suggestion = useDidYouMean(query, vocabulary, hasResultsFor);
  return {
    active,
    words,
    rows,
    suggestion,
    /** Lessons are being read, or the query has not settled. */
    pending: active && (docs == null || settled !== query),
    error: loaded?.error ?? null,
    unreadable: loaded?.unreadable ?? 0,
  };
}
