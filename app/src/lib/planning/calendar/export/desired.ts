import { startOfDay } from "@/lib/format/format";
import { addDays, DAY_MS } from "../dates";
import { EXTERNAL_SUBJECT, NO_SUBJECT, type CalEvent } from "../model";
import type { MacExportEvent, MacExportWriteEvent } from "./bridge";
import { SLOT_DEFAULT_LAYERS, SLOT_LAYERS, type ExportLayer, type ExportSlot } from "./slots";

const EXPORT_LAYERS: readonly ExportLayer[] = ["class", "due", "lecture", "note", "task"];

export const EXPORT_DAYS_BACK = 30;
export const EXPORT_DAYS_AHEAD = 400;

/** A timed instant (deadline, note, task) goes out as a 15-minute event, not a
 *  zero-length one: Calendar on the Mac and the phone draws a zero-length
 *  event as a sliver that can't be read or dragged. */
export const INSTANT_MINUTES = 15;

export function isExportLayer(value: unknown): value is ExportLayer {
  return typeof value === "string" && (EXPORT_LAYERS as readonly string[]).includes(value);
}

/** Every layer stored in `external_calendars.export_layers`, the slot's own
 *  or not; unreadable means the slot's default. Only the split
 *  (`splitLegacyLayers`) reads layers outside the slot. */
export function storedExportLayers(raw: string | null, slot: ExportSlot): ExportLayer[] {
  const fallback = [...SLOT_DEFAULT_LAYERS[slot]];
  if (raw == null) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? [...new Set(parsed.filter(isExportLayer))] : fallback;
  } catch {
    return fallback;
  }
}

/** The layers a row sends, never one outside its slot. */
export function parseExportLayers(raw: string | null, slot: ExportSlot): ExportLayer[] {
  return storedExportLayers(raw, slot).filter((l) => SLOT_LAYERS[slot].includes(l));
}

/** One event as Oculus wants it in its calendar. */
export interface DesiredEvent {
  oculusId: string;
  /** A `local_events` note: the only kind that syncs both ways. */
  twoWay: boolean;
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  location: string | null;
  description: string | null;
  url: string | null;
  fingerprint: string;
}

function trimmed(value: string | null | undefined): string | null {
  const t = value?.trim();
  return t ? t : null;
}

/** Whole-second UTC, the form EventKit's times come back in. */
function utcSeconds(date: Date): string {
  return new Date(Math.floor(date.getTime() / 1000) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function instantEnd(start: Date): Date {
  const dayEnd = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 23, 59, 59);
  return new Date(Math.max(start.getTime(), Math.min(start.getTime() + INSTANT_MINUTES * 60_000, dayEnd.getTime())));
}

/** Start and end as written and compared: an all-day span runs local
 *  midnight to the exclusive next one; a timed event with no end lasts
 *  `INSTANT_MINUTES`, cut at 23:59:59 (as `export_write_bounds` does). */
export function exportTimes(start: Date, end: Date | null, allDay: boolean): { startAt: string; endAt: string } {
  if (allDay) {
    const first = startOfDay(start);
    let after = addDays(first, 1);
    if (end && end.getTime() > first.getTime()) {
      const midnight = end.getHours() === 0 && end.getMinutes() === 0 && end.getSeconds() === 0;
      const candidate = midnight ? end : addDays(startOfDay(end), 1);
      if (candidate.getTime() > first.getTime()) after = candidate;
    }
    return { startAt: utcSeconds(first), endAt: utcSeconds(after) };
  }
  const to = end && end.getTime() > start.getTime() ? end : instantEnd(start);
  return { startAt: utcSeconds(start), endAt: utcSeconds(to) };
}

/** The title as the calendar draws it, after the subject's code: "MAST20004 ·
 *  Problem set 4", unless it already starts with the code. Personal events
 *  keep their bare title. */
export function exportTitle(e: Pick<CalEvent, "subjectId" | "subjectCode" | "title">): string {
  const title = e.title.trim();
  const code = e.subjectCode.trim();
  if (e.subjectId === NO_SUBJECT || e.subjectId === EXTERNAL_SUBJECT || !code) return title || "Untitled";
  if (!title) return code;
  const next = title.charAt(code.length);
  if (title.startsWith(code) && (next === "" || !/[\p{L}\p{N}]/u.test(next))) return title;
  return `${code} · ${title}`;
}

/** A pulled title without the code `exportTitle` put in front of it. */
export function stripExportTitle(remote: string, code: string | null): string {
  const title = remote.trim();
  const prefix = code ? `${code} · ` : null;
  if (prefix && title.startsWith(prefix)) return title.slice(prefix.length).trim() || title;
  return title || "Untitled";
}

/** FNV-1a, two lanes: a stable 32-hex digest of what an event says. */
function digest(text: string): string {
  const mask = 0xffffffffffffffffn;
  const prime = 0x100000001b3n;
  let a = 0xcbf29ce484222325n;
  let b = 0x84222325cbf29ce4n;
  for (let i = 0; i < text.length; i++) {
    const c = BigInt(text.charCodeAt(i));
    a = ((a ^ c) * prime) & mask;
    b = ((b ^ (c + BigInt(i))) * prime) & mask;
  }
  return a.toString(16).padStart(16, "0") + b.toString(16).padStart(16, "0");
}

interface FingerprintFields {
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  description: string | null;
  location: string | null;
  url: string | null;
}

/** What an event says, hashed. A note leaves out location and URL: it has
 *  neither, so one added in Calendar is the student's and not a change. */
export function fingerprint(f: FingerprintFields, twoWay: boolean): string {
  const parts: unknown[] = [f.title.trim(), f.startAt, f.endAt, f.allDay, trimmed(f.description)];
  if (!twoWay) parts.push(trimmed(f.location), trimmed(f.url));
  return digest(JSON.stringify(parts));
}

/** A Calendar event's fingerprint, its times read the way Oculus writes them. */
export function remoteFingerprint(r: MacExportEvent, twoWay: boolean): string {
  const start = new Date(r.startAt);
  const times = Number.isNaN(start.getTime())
    ? { startAt: r.startAt, endAt: r.endAt ?? r.startAt }
    : exportTimes(start, r.endAt ? new Date(r.endAt) : null, r.allDay);
  return fingerprint({ ...r, ...times }, twoWay);
}

/** One calendar event as it goes out. */
export function toDesired(e: CalEvent): DesiredEvent {
  const twoWay = e.kind === "note" && e.localId != null;
  const fields = {
    title: exportTitle(e),
    ...exportTimes(e.start, e.end, e.allDay),
    allDay: e.allDay,
    location: trimmed(e.location),
    description: trimmed(e.description),
    url: trimmed(e.url),
  };
  return { oculusId: e.id, twoWay, ...fields, fingerprint: fingerprint(fields, twoWay) };
}

/** What goes out: the chosen layers, 30 days back to 400 ahead, never an
 *  imported event. */
export function desiredEvents(events: readonly CalEvent[], layers: readonly ExportLayer[], nowMs: number): DesiredEvent[] {
  const chosen = new Set<string>(layers);
  const from = nowMs - EXPORT_DAYS_BACK * DAY_MS;
  const to = nowMs + EXPORT_DAYS_AHEAD * DAY_MS;
  return events
    .filter((e) => e.kind !== "external" && chosen.has(e.kind))
    .filter((e) => {
      const start = e.start.getTime();
      return !Number.isNaN(start) && (e.end?.getTime() ?? start) >= from && start <= to;
    })
    .map(toDesired);
}

/** The fingerprint of every one-way event in the window, in every layer,
 *  whichever calendars are on: an unmapped event that reads exactly as one is
 *  a lost copy of Oculus's own, never a new note. */
export function oneWayFingerprints(events: readonly CalEvent[], nowMs: number): Set<string> {
  const all = desiredEvents(events, EXPORT_LAYERS, nowMs);
  return new Set(all.filter((d) => !d.twoWay).map((d) => d.fingerprint));
}

export function toWriteEvent(d: DesiredEvent): MacExportWriteEvent {
  return {
    oculusId: d.oculusId,
    title: d.title,
    startAt: d.startAt,
    endAt: d.endAt,
    allDay: d.allDay,
    location: d.location,
    description: d.description,
    url: d.url,
    preserveRemoteExtras: d.twoWay,
  };
}
