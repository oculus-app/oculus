import type { CalSubjectFilter } from "./display";
import { EXTERNAL_SUBJECT, NO_SUBJECT, type CalEvent } from "./model";

/** A subject filter's id for no subject (Tasks' and Calendar's). */
export const PERSONAL_KEY = "personal";

/** A subject as the calendar's Filter needs it. */
export interface CalFilterSubject {
  id: number;
  code: string;
  name: string;
  is_current: boolean;
}

/** An event's filter id: its subject's full code, or {@link PERSONAL_KEY}. A
 *  subject the subjects table does not know keeps the event's bare code. */
export function subjectKey(e: CalEvent, codeById: ReadonlyMap<number, string>): string {
  return e.subjectId === NO_SUBJECT ? PERSONAL_KEY : (codeById.get(e.subjectId) ?? e.subjectCode);
}

/** Past terms' subject codes: the ones hidden until picked. */
export function pastCodes(subjects: readonly CalFilterSubject[]): Set<string> {
  return new Set(subjects.filter((s) => !s.is_current).map((s) => s.code));
}

/**
 * Whether an event with filter id `key` shows. With nothing picked, this
 * term's subjects and Personal show and past terms' do not; "is any of"
 * shows exactly the picked; "is none of" takes the picked out of the default.
 */
export function subjectShown(key: string, filter: CalSubjectFilter, past: ReadonlySet<string>): boolean {
  if (filter.subjects.length === 0) return !past.has(key);
  const picked = filter.subjects.includes(key);
  return filter.not ? !picked && !past.has(key) : picked;
}

/** Whether `e` passes the subject filter. An imported event has no subject,
 *  so only its calendar's Display toggle hides it. */
export function eventSubjectShown(
  e: CalEvent,
  filter: CalSubjectFilter,
  past: ReadonlySet<string>,
  codeById: ReadonlyMap<number, string>,
): boolean {
  return e.subjectId === EXTERNAL_SUBJECT || subjectShown(subjectKey(e, codeById), filter, past);
}

/**
 * What Filter lists: each subject with an event, or already picked, this
 * term's first and then past terms' (each by code), and whether Personal
 * has a row.
 */
export function filterSubjects(
  events: readonly CalEvent[],
  subjects: readonly CalFilterSubject[],
  filter: CalSubjectFilter,
): { current: CalFilterSubject[]; past: CalFilterSubject[]; personal: boolean } {
  const ids = new Set(events.map((e) => e.subjectId));
  const listed = subjects
    .filter((s) => ids.has(s.id) || filter.subjects.includes(s.code))
    .sort((a, b) => a.code.localeCompare(b.code));
  return {
    current: listed.filter((s) => s.is_current),
    past: listed.filter((s) => !s.is_current),
    personal: ids.has(NO_SUBJECT) || filter.subjects.includes(PERSONAL_KEY),
  };
}
