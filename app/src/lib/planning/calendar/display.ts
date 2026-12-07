import type { CalEvent, CalKind } from "./model";
import { isCalView, type CalView } from "./views";

/**
 * What the Calendar page draws and keeps: the view, the layers and imported
 * calendars switched off, 24 hours, and the subject filter. One JSON object in localStorage
 * (`oculus-calendar-display-v1`), read back field by field as Tasks' Display
 * is, so an old or edited value costs only the field it spoils.
 */
export const CAL_DISPLAY_KEY = "oculus-calendar-display-v1";

/** The layers, in the order Display lists them. Imported calendars are
 *  toggled one by one instead (`hiddenCalendars`), so `external` is not here. */
export const LAYERS: readonly { id: Exclude<CalKind, "external">; label: string }[] = [
  { id: "class", label: "Classes" },
  { id: "due", label: "Deadlines" },
  { id: "lecture", label: "Recordings" },
  { id: "note", label: "Notes" },
  { id: "task", label: "Tasks" },
];

const isLayer = (value: unknown): value is CalKind => LAYERS.some((l) => l.id === value);

const isCalendarId = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

/** Subject filter ids are full codes, or `"personal"`; empty is the default
 *  set (`shownByDefault`). `not` flips "is any of" to "is none of". */
export interface CalSubjectFilter {
  subjects: string[];
  not: boolean;
}

export interface CalDisplay {
  view: CalView;
  /** Layers switched off. */
  hidden: CalKind[];
  /** Imported calendars switched off, by `external_calendars.id`. */
  hiddenCalendars: number[];
  /** The week grid shows 0–24h rather than the hours in use. */
  fullDay: boolean;
  /** Kept with Display's choices but cleared by Filter's Clear, not its Reset. */
  filter: CalSubjectFilter;
}

export const NO_SUBJECT_FILTER: CalSubjectFilter = { subjects: [], not: false };

export const DEFAULT_CAL_DISPLAY: CalDisplay = {
  view: "week",
  hidden: [],
  hiddenCalendars: [],
  fullDay: false,
  filter: NO_SUBJECT_FILTER,
};

/** Each listed value once, keeping only what `keep` accepts; `null` when not an array. */
function readList<T>(value: unknown, keep: (item: unknown) => item is T): T[] | null {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.filter(keep))];
}

const isString = (value: unknown): value is string => typeof value === "string" && value !== "";

function readFilter(value: unknown): CalSubjectFilter {
  const stored = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    subjects: readList(stored.subjects, isString) ?? [],
    not: typeof stored.not === "boolean" ? stored.not : false,
  };
}

/** The stored JSON, or the default for anything unreadable, field by field. */
export function readCalDisplay(raw: string | null): CalDisplay {
  let stored: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw == null ? null : JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed as Record<string, unknown>;
  } catch {
    // Malformed JSON: every field takes its default.
  }
  return {
    view: isCalView(stored.view) ? stored.view : DEFAULT_CAL_DISPLAY.view,
    hidden: readList(stored.hidden, isLayer) ?? [...DEFAULT_CAL_DISPLAY.hidden],
    hiddenCalendars: readList(stored.hiddenCalendars, isCalendarId) ?? [...DEFAULT_CAL_DISPLAY.hiddenCalendars],
    fullDay: typeof stored.fullDay === "boolean" ? stored.fullDay : DEFAULT_CAL_DISPLAY.fullDay,
    filter: readFilter(stored.filter),
  };
}

export function writeCalDisplay(display: CalDisplay): string {
  return JSON.stringify(display);
}

/** Display's own choices back to their defaults; the subject filter stays. */
export function resetCalDisplay(display: CalDisplay): CalDisplay {
  return { ...DEFAULT_CAL_DISPLAY, hidden: [], hiddenCalendars: [], filter: display.filter };
}

export function isDefaultCalDisplay(display: CalDisplay): boolean {
  return writeCalDisplay(resetCalDisplay(display)) === writeCalDisplay(display);
}

/** Whether `e`'s layer, or for an imported event its calendar, is switched
 *  on. The timetable rule (a subject with classes drops its recordings) runs
 *  in `loadCalendar`, before this. */
export function layerShown(e: CalEvent, display: CalDisplay): boolean {
  if (e.kind === "external") return e.calendarId == null || !display.hiddenCalendars.includes(e.calendarId);
  return !display.hidden.includes(e.kind);
}
