import { useMemo, type CSSProperties } from "react";
import { PERSONAL_COLOR, type IconPreference } from "@/lib/ui/iconPreferences";
import {
  resolveSubjectColor,
  useSubjectIconStore,
} from "@/stores/planning/subjectIconStore";
import { NO_SUBJECT, isSelfImposed, type CalEvent } from "./model";

export interface CalToneProps {
  className: string;
  style: CSSProperties;
  "data-gone"?: "";
}

/**
 * Resolves each event's subject id to its subject icon colour (student pick,
 * else term-distinct automatic colour, else hash fallback). Personal
 * (`NO_SUBJECT`) always resolves to neutral grey.
 */
export function calendarColors(
  events: readonly Pick<CalEvent, "subjectId" | "subjectCode">[],
  prefs?: Readonly<Record<string, IconPreference>>,
  autoColors?: Readonly<Record<string, string>>,
): Map<number, string> {
  const colors = new Map<number, string>([[NO_SUBJECT, PERSONAL_COLOR]]);
  for (const e of events) {
    if (e.subjectId === NO_SUBJECT || colors.has(e.subjectId)) continue;
    colors.set(e.subjectId, resolveSubjectColor(e.subjectCode, prefs, autoColors));
  }
  return colors;
}

/**
 * Live map of subject id -> icon colour for calendar views, reacting to
 * icon-picker edits and term-level automatic colour assignment.
 */
export function useCalendarColors(
  events: readonly Pick<CalEvent, "subjectId" | "subjectCode">[],
): Map<number, string> {
  const prefs = useSubjectIconStore((s) => s.prefs);
  const autoColors = useSubjectIconStore((s) => s.autoColors);
  return useMemo(
    () => calendarColors(events, prefs, autoColors),
    [events, prefs, autoColors],
  );
}

/** Props that feed a resolved icon colour into `app/src/styles/calendar.css`. */
export function calTone(color: string | undefined, gone: boolean): CalToneProps {
  return {
    className: "cal-tone",
    style: { "--tone": color || PERSONAL_COLOR } as CSSProperties,
    ...(gone ? { "data-gone": "" as const } : {}),
  };
}

/**
 * Fill token for an instant chip (shared by Week and Month): quieter for
 * self-set notes and tasks, stronger for course deadlines.
 */
export function instantFill(event: Pick<CalEvent, "kind">): string {
  return isSelfImposed(event) ? "var(--tone-fill-quiet)" : "var(--tone-fill-strong)";
}
