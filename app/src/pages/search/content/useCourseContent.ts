import { useCallback, useEffect, useRef, useState } from "react";
import { searchCourseContent, type CourseContentResult, type SourceId } from "@/lib/search/courseContent";

/** Rows asked of each group; terms and the Subject pill narrow them after. */
export const LIMIT_PER_GROUP = 40;

/** After the last keystroke, so a fast typist asks once. */
const SETTLE_MS = 200;

export type Slot<G> = { status: "loading" } | { status: "ready"; group: G } | { status: "error"; message: string };

/** What each source holds for the settled query; a source never asked has no entry. */
export type Slots = { [K in SourceId]?: Slot<CourseContentResult[K]> };

/**
 * Course content's four searches for `query`, each asked on its own so a
 * group lands as it finishes. Only ticked sources are asked; one unticked
 * keeps what it had, and ticking it again asks only if it was never asked for
 * this query. A failed group is its own slot (`retry` asks it again), never an
 * empty one. Returns the query the slots answer, which trails the field by the
 * settle time.
 */
export function useCourseContent(query: string, ticked: readonly SourceId[]) {
  const [settled, setSettled] = useState("");
  const [state, setState] = useState<{ query: string; slots: Slots }>({ query: "", slots: {} });
  const asked = useRef<{ query: string; ids: Set<SourceId> }>({ query: "", ids: new Set() });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(query.trim()), query.trim() ? SETTLE_MS : 0);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (asked.current.query !== settled) {
      asked.current = { query: settled, ids: new Set() };
      setState({ query: settled, slots: {} });
    }
    if (!settled) return;
    for (const id of ticked) {
      if (asked.current.ids.has(id)) continue;
      asked.current.ids.add(id);
      // One id, one group type: the union a loop variable has is wider than the slot.
      const put = (slot: Slot<unknown>) =>
        setState((s) => (s.query === settled ? { ...s, slots: { ...s.slots, [id]: slot } as Slots } : s));
      put({ status: "loading" });
      searchCourseContent(settled, { limitPerGroup: LIMIT_PER_GROUP, only: [id] }).then(
        (result) => {
          const group = result[id];
          put(group.error === null ? { status: "ready", group } : { status: "error", message: group.error });
        },
        (e) => put({ status: "error", message: e instanceof Error ? e.message : String(e) }),
      );
    }
  }, [settled, ticked, attempt]);

  const retry = useCallback((id: SourceId) => {
    asked.current.ids.delete(id);
    setAttempt((n) => n + 1);
  }, []);

  return { settled: state.query, slots: state.slots, retry };
}
