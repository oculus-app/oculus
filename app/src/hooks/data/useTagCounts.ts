import { useCallback, useEffect, useRef, useState } from "react";
import { getTagTaskCounts, PROJECTS_UPDATED_EVENT } from "@/lib/planning/projects";
import { useWindowEvent } from "@/hooks/backend/useEvents";

/** Tasks per tag id, read only while `enabled` (a picker is open) and again on
 *  `PROJECTS_UPDATED_EVENT` meanwhile; empty until the first read lands. */
export function useTagCounts(enabled: boolean): ReadonlyMap<number, number> {
  const [counts, setCounts] = useState<ReadonlyMap<number, number>>(() => new Map());
  // Only the newest read lands when a burst of writes resolves out of order.
  const run = useRef(0);

  const load = useCallback(() => {
    if (!enabled) return;
    const token = ++run.current;
    getTagTaskCounts()
      .then((next) => {
        if (run.current === token) setCounts(next);
      })
      .catch((e) => console.error("read tag counts failed", e));
  }, [enabled]);

  useEffect(load, [load]);
  useWindowEvent(PROJECTS_UPDATED_EVENT, load);
  return counts;
}
