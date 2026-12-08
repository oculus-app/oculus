import type { DbCalendarExport } from "@/lib/db";
import { decodeRemoteIds, encodeRemoteIds, type MacExportEvent } from "./bridge";
import { remoteFingerprint, type DesiredEvent } from "./desired";

/** Only the events of the one calendar a row writes to; anything else is
 *  never read or written, whatever the bridge returned. */
export function ownEvents(remote: readonly MacExportEvent[], calendarIdentifier: string): MacExportEvent[] {
  if (!calendarIdentifier) return [];
  return remote.filter((r) => r.calendarIdentifier === calendarIdentifier);
}

/** Each mapping's Calendar event: by item identifier first, then by external
 *  identifier, each event claimed once. A mapping with no event here is gone
 *  (or not found yet). */
export function matchMappings(
  mappings: readonly DbCalendarExport[],
  owned: readonly MacExportEvent[],
): Map<string, MacExportEvent> {
  const matched = new Map<string, MacExportEvent>();
  const claimed = new Set<MacExportEvent>();
  const pass = (key: (ref: ReturnType<typeof decodeRemoteIds>) => string | null, field: "itemId" | "externalId") => {
    for (const m of mappings) {
      if (matched.has(m.oculus_id)) continue;
      const want = key(decodeRemoteIds(m.external_id));
      const hit = want ? owned.find((r) => !claimed.has(r) && r[field] === want) : undefined;
      if (hit) {
        matched.set(m.oculus_id, hit);
        claimed.add(hit);
      }
    }
  };
  pass((ref) => ref.itemId, "itemId");
  pass((ref) => ref.externalId, "externalId");
  return matched;
}

/** The mapping row for an Oculus item and its Calendar event. */
export function mappingFor(
  calendarId: number,
  oculusId: string,
  event: Pick<MacExportEvent, "itemId" | "externalId" | "lastModifiedAt">,
  fp: string,
): DbCalendarExport {
  return {
    calendar_id: calendarId,
    oculus_id: oculusId,
    external_id: encodeRemoteIds(event),
    fingerprint: fp,
    remote_modified_at: event.lastModifiedAt,
  };
}

/** Whether a matched event's stored identifiers or modified time are stale. */
export function needsRefresh(m: DbCalendarExport, r: MacExportEvent): boolean {
  return m.external_id !== encodeRemoteIds(r) || m.remote_modified_at !== r.lastModifiedAt;
}

export interface AdoptInput {
  calendarId: number;
  mappings: readonly DbCalendarExport[];
  owned: readonly MacExportEvent[];
  desired: readonly DesiredEvent[];
  /** Whether a mapped Oculus id is a two-way note (fingerprinted without
   *  location and URL). */
  isTwoWay: (oculusId: string) => boolean;
}

/**
 * Re-finds Oculus's own events that no identifier matches, by what they say:
 * a mapping whose identifiers both changed, or an event saved to Calendar
 * whose mapping was never written. Without this, a note would count as gone
 * and a class would come back as a new note.
 */
export function adoptByFingerprint(input: AdoptInput): DbCalendarExport[] {
  const matched = matchMappings(input.mappings, input.owned);
  const claimed = new Set(matched.values());
  const mapped = new Set(input.mappings.map((m) => m.oculus_id));
  const wanted = [
    ...input.mappings
      .filter((m) => !matched.has(m.oculus_id))
      .map((m) => ({ oculusId: m.oculus_id, fp: m.fingerprint, twoWay: input.isTwoWay(m.oculus_id) })),
    ...input.desired
      .filter((d) => !mapped.has(d.oculusId))
      .map((d) => ({ oculusId: d.oculusId, fp: d.fingerprint, twoWay: d.twoWay })),
  ];
  const adopted: DbCalendarExport[] = [];
  for (const w of wanted) {
    const hit = input.owned.find((r) => !claimed.has(r) && remoteFingerprint(r, w.twoWay) === w.fp);
    if (!hit) continue;
    claimed.add(hit);
    adopted.push(mappingFor(input.calendarId, w.oculusId, hit, w.fp));
  }
  return adopted;
}

/** `mappings` with `writes` applied over them by Oculus id. */
export function withMappings(
  mappings: readonly DbCalendarExport[],
  writes: readonly DbCalendarExport[],
  deletes: readonly string[] = [],
): DbCalendarExport[] {
  const byId = new Map(mappings.map((m) => [m.oculus_id, m]));
  for (const w of writes) byId.set(w.oculus_id, w);
  for (const id of deletes) byId.delete(id);
  return [...byId.values()];
}
