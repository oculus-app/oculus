import type { DbCalendarExport, DbLocalEvent, LocalEventInput } from "@/lib/db";
import { displayCode, sqliteUtcToMs, startOfDay } from "@/lib/format/format";
import { addDays } from "../dates";
import { fromLocalRow } from "../load";
import type { MacExportEvent } from "./bridge";
import { exportTimes, remoteFingerprint, stripExportTitle, toDesired, type DesiredEvent } from "./desired";
import { mappingFor, matchMappings, needsRefresh, ownEvents } from "./match";

export const NOTES_PAUSED_MESSAGE = "Oculus paused syncing notes: many disappeared from Calendar";

/** A `local_events` row that syncs both ways: a note, as the calendar reads it. */
export function isTwoWayRow(row: DbLocalEvent): boolean {
  return fromLocalRow(row)?.kind === "note";
}

export interface PullInput {
  calendarId: number;
  calendarIdentifier: string;
  mappings: readonly DbCalendarExport[];
  remote: readonly MacExportEvent[];
  localEvents: readonly DbLocalEvent[];
  /** What goes out now (`desiredEvents`): a mapped note outside it is not
   *  expected in Calendar, so its missing event deletes nothing. */
  desired: readonly DesiredEvent[];
  /** `oneWayFingerprints`: every one-way event, whatever this calendar sends. */
  oneWay: ReadonlySet<string>;
}

export interface PullPlan {
  /** Too many mapped notes went missing at once: nothing is deleted or
   *  created, and the row says so. */
  paused: boolean;
  /** `seen` is the note as read, for a compare-and-set write. */
  updates: { localId: number; seen: DbLocalEvent; input: LocalEventInput; mapping: DbCalendarExport }[];
  deletes: { localId: number; seen: DbLocalEvent; oculusId: string }[];
  /** New notes; each mapping's `oculus_id` is set once the note exists. */
  creates: { input: LocalEventInput; mapping: DbCalendarExport }[];
  /** Mappings whose identifiers or modified time moved, with nothing to apply. */
  refreshes: DbCalendarExport[];
}

/** What a note stores for a Calendar event: no end for a one-day all-day
 *  event or a bare instant, as the calendar writes notes itself. */
function noteFields(r: MacExportEvent, code: string | null): Omit<LocalEventInput, "subjectId" | "kind"> {
  const start = new Date(r.startAt);
  const { startAt, endAt } = exportTimes(start, r.endAt ? new Date(r.endAt) : null, r.allDay);
  const plain = r.allDay
    ? exportTimes(startOfDay(start), addDays(startOfDay(start), 1), true).endAt
    : exportTimes(start, null, false).endAt;
  return {
    title: stripExportTitle(r.title, code),
    startAt,
    endAt: endAt === plain ? null : endAt,
    allDay: r.allDay,
    notes: r.description?.trim() || null,
  };
}

/** Whether Calendar's edit is newer than Oculus's; a tie keeps Oculus's. */
function calendarIsNewer(r: MacExportEvent, row: DbLocalEvent): boolean {
  const remote = sqliteUtcToMs(r.lastModifiedAt);
  const local = sqliteUtcToMs(row.updated_at) ?? sqliteUtcToMs(row.created_at) ?? 0;
  return remote != null && remote > local;
}

/**
 * Notes, Calendar to Oculus. For each mapped note: changed only in Calendar
 * → the note takes it; changed on both sides → the later edit wins; gone
 * from Calendar → the note is deleted, unless more than half of the mapped
 * notes (and at least two) went at once. Only a note still going out, whose
 * event was saved (not just planned), counts as gone. An unmapped event
 * becomes a note, unless it reads exactly as a one-way Oculus event. A note
 * with no mapping is never touched.
 */
export function planPull(input: PullInput): PullPlan {
  const owned = ownEvents(input.remote, input.calendarIdentifier);
  const matched = matchMappings(input.mappings, owned);
  const claimed = new Set(matched.values());
  const notes = new Map(
    input.localEvents.filter(isTwoWayRow).map((row): [string, DbLocalEvent] => [`local_${row.id}`, row]),
  );
  const mappedNotes = input.mappings.filter((m) => notes.has(m.oculus_id));
  const exported = new Set(input.desired.map((d) => d.oculusId));
  const expected = mappedNotes.filter((m) => m.external_id !== "" && exported.has(m.oculus_id));
  const missing = expected.filter((m) => !matched.has(m.oculus_id));
  const paused = missing.length >= 2 && missing.length * 2 > expected.length;

  const plan: PullPlan = { paused, updates: [], deletes: [], creates: [], refreshes: [] };
  if (!paused) {
    for (const m of missing) {
      const seen = notes.get(m.oculus_id)!;
      plan.deletes.push({ localId: seen.id, seen, oculusId: m.oculus_id });
    }
  }

  for (const m of mappedNotes) {
    const r = matched.get(m.oculus_id);
    if (!r) continue;
    const row = notes.get(m.oculus_id)!;
    const local = fromLocalRow(row);
    const localFp = local ? toDesired(local).fingerprint : null;
    const remoteFp = remoteFingerprint(r, true);
    const localChanged = localFp !== m.fingerprint;
    const remoteChanged = remoteFp !== m.fingerprint;
    if (remoteChanged && (!localChanged || calendarIsNewer(r, row))) {
      const code = row.subject_code ? displayCode(row.subject_code) : null;
      plan.updates.push({
        localId: row.id,
        seen: row,
        input: { subjectId: row.subject_id, kind: row.kind, ...noteFields(r, code) },
        mapping: mappingFor(input.calendarId, m.oculus_id, r, remoteFp),
      });
    } else if (!localChanged && needsRefresh(m, r)) {
      plan.refreshes.push(mappingFor(input.calendarId, m.oculus_id, r, m.fingerprint));
    }
  }

  if (!paused) {
    for (const r of owned) {
      if (claimed.has(r) || Number.isNaN(new Date(r.startAt).getTime())) continue;
      // A copy of a class or deadline whose mapping was lost is Oculus's own.
      if (input.oneWay.has(remoteFingerprint(r, false))) continue;
      plan.creates.push({
        input: { subjectId: null, kind: "note", source: "calendar", ...noteFields(r, null) },
        mapping: mappingFor(input.calendarId, "", r, remoteFingerprint(r, true)),
      });
    }
  }
  return plan;
}
