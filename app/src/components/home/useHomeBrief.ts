import { useCallback, useMemo, useState } from "react";
import { useSubjects } from "@/hooks/data/useSubjects";
import type { DueSubject } from "@/lib/activity/homeBrief";
import { displayCode } from "@/lib/format/format";
import {
  CALENDAR_UPDATED_EVENT,
  loadCalendar,
  type CalEvent,
} from "@/lib/planning/calendar";
import { PROJECTS_UPDATED_EVENT } from "@/lib/planning/projects";
import { dueBySubject, getItems } from "@/lib/revision";
import { REVISION_UPDATED_EVENT } from "@/lib/revision/writes";
import { useHomeSection } from "./useHomeSection";

/** Calendar rows change on sync, and tasks (read live) on any project write.
 *  Module-level for stable references — see `useHomeSection`. */
const CALENDAR_EVENTS = [CALENDAR_UPDATED_EVENT, PROJECTS_UPDATED_EVENT];
const REVISION_EVENTS = [REVISION_UPDATED_EVENT];

/**
 * The two reads several Home blocks share: the calendar (the heading's exam,
 * Ask's suggestions, Today) and the flashcards due per subject (the Practise
 * suggestion). Each is null until its first read lands.
 */
export function useHomeBrief() {
  const [events, setEvents] = useState<CalEvent[] | null>(null);
  const [dueRows, setDueRows] = useState<{ subjectId: number | null; due: number }[] | null>(null);
  const { subjects } = useSubjects();

  const readCalendar = useCallback(() => {
    loadCalendar()
      .then(setEvents)
      .catch((e) => {
        console.error(e);
        setEvents([]);
      });
  }, []);

  const readDue = useCallback(() => {
    getItems()
      .then((items) => setDueRows(dueBySubject(items, Date.now())))
      .catch((e) => {
        console.error(e);
        setDueRows([]);
      });
  }, []);

  useHomeSection(readCalendar, CALENDAR_EVENTS);
  useHomeSection(readDue, REVISION_EVENTS);

  // Only subjects the Review page can open: General items have no scope there.
  const due = useMemo<DueSubject[] | null>(() => {
    if (!dueRows) return null;
    const byId = new Map(subjects.map((s) => [s.id, s]));
    return dueRows.flatMap((r) => {
      const subject = r.subjectId == null ? undefined : byId.get(r.subjectId);
      return subject ? [{ subjectId: subject.id, code: displayCode(subject.code), due: r.due }] : [];
    });
  }, [dueRows, subjects]);

  return { events, due };
}
