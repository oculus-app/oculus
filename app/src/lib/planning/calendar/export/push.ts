import type { DbCalendarExport } from "@/lib/db";
import type { MacExportBatch, MacExportEvent } from "./bridge";
import { remoteFingerprint, toWriteEvent, type DesiredEvent } from "./desired";
import { mappingFor, matchMappings, needsRefresh, ownEvents } from "./match";

export interface PushInput {
  calendarId: number;
  calendarIdentifier: string;
  desired: readonly DesiredEvent[];
  mappings: readonly DbCalendarExport[];
  remote: readonly MacExportEvent[];
  /** The pull paused: a mapped note missing from Calendar is left alone, not
   *  created again, so the next run can still find it. */
  notesPaused: boolean;
}

export interface PushPlan {
  batch: MacExportBatch;
  /** Mappings to drop once the batch is written. */
  dropped: string[];
  /** Mappings whose identifiers or modified time moved, with nothing to write. */
  refreshes: DbCalendarExport[];
}

/**
 * Oculus to Calendar. A desired event with no mapping is created, and so is
 * one whose event is gone; one whose fingerprint moved, or whose Calendar
 * event no longer matches it (an edit made there), is written again; a
 * mapped event that left the set is deleted.
 */
export function planPush(input: PushInput): PushPlan {
  const owned = ownEvents(input.remote, input.calendarIdentifier);
  const matched = matchMappings(input.mappings, owned);
  const mappings = new Map(input.mappings.map((m) => [m.oculus_id, m]));
  const plan: PushPlan = { batch: { creates: [], updates: [], deletes: [] }, dropped: [], refreshes: [] };

  for (const d of input.desired) {
    const m = mappings.get(d.oculusId);
    const r = matched.get(d.oculusId);
    if (!m || !r) {
      if (m && input.notesPaused && d.twoWay) continue;
      plan.batch.creates.push(toWriteEvent(d));
    } else if (d.fingerprint !== m.fingerprint || remoteFingerprint(r, d.twoWay) !== d.fingerprint) {
      plan.batch.updates.push({ target: { itemId: r.itemId, externalId: r.externalId }, event: toWriteEvent(d) });
    } else if (needsRefresh(m, r)) {
      plan.refreshes.push(mappingFor(input.calendarId, d.oculusId, r, d.fingerprint));
    }
  }

  const wanted = new Set(input.desired.map((d) => d.oculusId));
  for (const m of input.mappings) {
    if (wanted.has(m.oculus_id)) continue;
    const r = matched.get(m.oculus_id);
    if (r) {
      plan.batch.deletes.push({ oculusId: m.oculus_id, target: { itemId: r.itemId, externalId: r.externalId } });
    }
    plan.dropped.push(m.oculus_id);
  }
  return plan;
}
