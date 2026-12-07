import { useMemo, type CSSProperties } from "react";
import { PERSONAL_COLOR, type IconPreference } from "@/lib/ui/iconPreferences";
import {
  resolveSubjectColor,
  useSubjectIconStore,
} from "@/stores/planning/subjectIconStore";
import { isTagColor, type TagColor } from "@/lib/planning/projects/tags";
import { EXTERNAL_SUBJECT, NO_SUBJECT, isSelfImposed, type CalEvent } from "./model";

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
    if (e.subjectId === NO_SUBJECT || e.subjectId === EXTERNAL_SUBJECT || colors.has(e.subjectId)) continue;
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

/** An imported calendar's stored colour as a tag palette key; one outside
 *  the palette draws as slate, as a tag's does. */
export function calendarTagColor(color: string): TagColor {
  return isTagColor(color) ? color : "slate";
}

/** An imported calendar's colour as `calTone` takes it. */
export function calendarTone(color: string): string {
  return `var(--color-tag-${calendarTagColor(color)})`;
}

/** The colour an event is drawn in: its imported calendar's, else its subject's. */
export function eventColor(e: Pick<CalEvent, "subjectId" | "calendarColor">, colors: ReadonlyMap<number, string>): string | undefined {
  return e.calendarColor != null ? calendarTone(e.calendarColor) : colors.get(e.subjectId);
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
 * self-set notes and tasks, stronger for course deadlines, and the near-card
 * fill for an all-day imported event in the strip.
 */
export function instantFill(event: Pick<CalEvent, "kind">): string {
  if (event.kind === "external") return "var(--tone-fill-ext)";
  return isSelfImposed(event) ? "var(--tone-fill-quiet)" : "var(--tone-fill-strong)";
}
