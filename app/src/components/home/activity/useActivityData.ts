import { useCallback, useEffect, useMemo, useState } from "react";
import { useTabActive } from "@/components/tabs/TabContext";
import { useSubjects } from "@/hooks/data/useSubjects";
import { useSubjectColors } from "@/stores/planning/subjectIconStore";
import {
  chartDays,
  dayKey,
  loadUsageContext,
  loadUsageDays,
  type UsageContextRow,
  type UsageDay,
} from "@/lib/activity/usage";
import { useHomeSection } from "@/components/home/useHomeSection";
import { EVENTS, POLL_MS } from "@/components/home/activity/constants";

/** The card's reads: usage per day and per context, and each subject's icon
 *  colour, re-read on events and on a poll. */
export function useActivityData(now: Date) {
  const [days, setDays] = useState<Map<string, UsageDay> | null>(null);
  const [context, setContext] = useState<UsageContextRow[] | null>(null);
  const { subjects } = useSubjects();
  const colors = useSubjectColors(subjects);
  const active = useTabActive();

  // Keyed on the date, so the minute tick of `now` doesn't rebuild the range.
  const today = dayKey(now);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const range = useMemo(() => chartDays(now), [today]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const prior = useMemo(() => chartDays(now, 1), [today]);

  const reload = useCallback(() => {
    loadUsageDays(new Date())
      .then(setDays)
      .catch((e) => {
        console.error(e);
        setDays(new Map());
      });
    loadUsageContext(new Date())
      .then(setContext)
      .catch((e) => {
        console.error(e);
        setContext([]);
      });
  }, []);

  useHomeSection(reload, EVENTS);

  useEffect(() => {
    if (!active) return;
    const id = setInterval(reload, POLL_MS);
    return () => clearInterval(id);
  }, [active, reload]);

  return { days, context, colors, subjects, today, range, prior };
}
