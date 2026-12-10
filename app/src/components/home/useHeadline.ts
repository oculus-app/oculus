import { useCallback, useEffect, useState } from "react";
import { useTabActive } from "@/components/tabs/TabContext";
import { headline } from "@/lib/activity/headline";
import { daysUntil, nextExam } from "@/lib/activity/homeBrief";
import { loadUsageHours, type DayHours } from "@/lib/activity/usage";
import type { CalEvent } from "@/lib/planning/calendar";
import { loadName, PROFILE_UPDATED_EVENT } from "@/lib/profile/name";
import { POLL_MS } from "./activity/constants";
import { useHomeSection } from "./useHomeSection";

const PROFILE_EVENTS = [PROFILE_UPDATED_EVENT];
const NO_EVENTS: string[] = [];

/** Home's heading, or null until the student's hours and name are read. The
 *  hours poll like the rhythm panel's, since a usage ping raises no event. */
export function useHeadline(events: readonly CalEvent[] | null, now: Date): string | null {
  const [hours, setHours] = useState<Map<string, DayHours> | null>(null);
  const [name, setName] = useState<string | null | undefined>(undefined);
  const active = useTabActive();

  const readHours = useCallback(() => {
    loadUsageHours(new Date())
      .then(setHours)
      .catch((e) => {
        console.error(e);
        setHours(new Map());
      });
  }, []);
  const readName = useCallback(() => {
    loadName()
      .then(setName)
      .catch((e) => {
        console.error(e);
        setName(null);
      });
  }, []);

  useHomeSection(readHours, NO_EVENTS);
  useHomeSection(readName, PROFILE_EVENTS);

  useEffect(() => {
    if (!active) return;
    const id = setInterval(readHours, POLL_MS);
    return () => clearInterval(id);
  }, [active, readHours]);

  if (hours === null || name === undefined) return null;
  const exam = events ? nextExam(events, now) : null;
  return headline({
    now,
    name,
    hours,
    exam: exam ? { code: exam.subjectId > 0 ? exam.subjectCode : exam.title, days: daysUntil(exam.start, now) } : null,
  });
}
