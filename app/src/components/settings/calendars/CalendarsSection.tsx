import { useCallback, useEffect, useState } from "react";
import { CalendarX } from "@phosphor-icons/react";
import { settingsSectionId } from "@/components/settings/shared/section";
import { Toast, ToastClose } from "@/components/ui/Toast";
import { useWindowEvent } from "@/hooks/backend/useEvents";
import {
  deleteExternalCalendar,
  listExternalCalendars,
  updateExternalCalendar,
  type DbExternalCalendar,
  type ExternalCalendarPatch,
} from "@/lib/db";
import {
  CALENDAR_UPDATED_EVENT,
  MAC_CALENDAR_STATUS_EVENT,
  connectMacCalendar,
  disableMacExport,
  enableMacExport,
  EXPORT_SLOTS,
  getMacCalendarStatus,
  isMacAccessDenied,
  isMacOS,
  raiseFirstFailure,
  setMacExportLayers,
  slotRow,
  syncCalendars,
  type ExportLayer,
  type ExportSlot,
  type MacCalendarStatus,
} from "@/lib/planning/calendar";
import { AddCalendarMenu } from "./AddCalendarMenu";
import { CalendarGroup } from "./CalendarGroup";
import { CALENDAR_COLUMNS } from "./CalendarRow";
import { ExportEnableRow } from "./ExportEnableRow";
import { MacCalendarDenied } from "./MacCalendarDenied";
import { ADD_CALENDAR_ITEMS, CALENDAR_SOURCES, SOURCE_ORDER } from "./sources";

/** Tell every calendar view (and this page) to read again. */
const changed = () => window.dispatchEvent(new CustomEvent(CALENDAR_UPDATED_EVENT));

/**
 * Settings → Calendars: the student's other calendars, grouped by source, each
 * with its direction, whether the agent sees it and when it last synced. The
 * Add calendar button appears once a source offers an item (`ADD_CALENDAR_ITEMS`).
 * Failed writes are said in a line under the list, never in a toast.
 */
export function CalendarsSection() {
  const [calendars, setCalendars] = useState<DbExternalCalendar[] | null>(null);
  const [macStatus, setMacStatus] = useState<MacCalendarStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** After Turn off: the calendar, and whether it left Calendar too (`null`: no toast). */
  const [turnedOff, setTurnedOff] = useState<{ name: string; removed: boolean } | null>(null);

  const reload = useCallback(() => {
    listExternalCalendars()
      .then(setCalendars)
      .catch((e) => {
        console.error(e);
        setCalendars((c) => c ?? []);
      });
  }, []);
  useEffect(reload, [reload]);
  useWindowEvent(CALENDAR_UPDATED_EVENT, reload);

  useEffect(() => {
    if (!isMacOS()) return;
    let active = true;
    getMacCalendarStatus().then((s) => {
      if (active && s) setMacStatus(s);
    });
    return () => {
      active = false;
    };
  }, []);

  useWindowEvent(MAC_CALENDAR_STATUS_EVENT, (ev) => {
    const status = (ev as CustomEvent<MacCalendarStatus>).detail;
    if (status) setMacStatus(status);
  });

  // If the student enables Calendar access in System Settings and switches back,
  // re-check without prompting and finish connecting or refreshing.
  useEffect(() => {
    if (!isMacOS() || !isMacAccessDenied(macStatus)) return;
    const onFocus = () => {
      void getMacCalendarStatus().then((next) => {
        if (!next || next === macStatus) return;
        setMacStatus(next);
        if (next === "full") {
          const hasMac = (calendars ?? []).some((c) => c.source === "mac");
          void (hasMac ? syncCalendars("mac").then(raiseFirstFailure) : connectMacCalendar()).catch(
            (e) => setError(String(e)),
          );
        }
      });
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [macStatus, calendars]);

  const write = (job: Promise<unknown>) => {
    setError(null);
    job.then(changed).catch((e) => setError(String(e)));
  };
  const change = (c: DbExternalCalendar, patch: ExternalCalendarPatch) => {
    const updated = { ...c, ...rowPatch(patch) };
    // Shown at once; the reload after the write confirms it.
    setCalendars((list) => list?.map((x) => (x.id === c.id ? updated : x)) ?? list);
    const shouldFetch =
      patch.role === "import" && c.role !== "import" && CALENDAR_SOURCES[c.source].refresh;
    write(
      updateExternalCalendar(c.id, patch).then(() =>
        shouldFetch ? CALENDAR_SOURCES[c.source].refresh!([updated], "row") : undefined,
      ),
    );
  };
  const remove = (c: DbExternalCalendar) => {
    setCalendars((list) => list?.filter((x) => x.id !== c.id) ?? list);
    const before = CALENDAR_SOURCES[c.source].onRemove;
    write((before ? before(c) : Promise.resolve()).then(() => deleteExternalCalendar(c.id)));
  };
  const enableExport = (slot?: ExportSlot) => {
    setError(null);
    return enableMacExport(slot);
  };
  const changeExportLayers = (c: DbExternalCalendar, layers: ExportLayer[]) => {
    const export_layers = JSON.stringify(layers);
    setCalendars((list) => list?.map((x) => (x.id === c.id ? { ...x, export_layers } : x)) ?? list);
    write(setMacExportLayers(c, layers));
  };
  const turnOffExport = (c: DbExternalCalendar) => {
    setCalendars((list) => list?.filter((x) => x.id !== c.id) ?? list);
    setError(null);
    disableMacExport(c)
      .then((removed) => setTurnedOff({ name: c.name, removed }))
      .catch((e) => setError(String(e)));
  };

  const macDenied = isMacOS() && isMacAccessDenied(macStatus);
  const offered = ADD_CALENDAR_ITEMS.filter(
    (item) =>
      (!item.offered || item.offered(calendars ?? [])) && !(item.id === "mac" && macDenied),
  );
  const groups = SOURCE_ORDER.filter((source) => source !== "mac" || isMacOS())
    .map((source) => ({
      source,
      rows: (calendars ?? []).filter((c) => c.source === source),
    }))
    .filter((g) => g.rows.length > 0 || (g.source === "mac" && macDenied));
  const hasRows = groups.some((g) => g.rows.length > 0);

  return (
    <section id={settingsSectionId("Calendars")}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-foreground">Calendars</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Your other calendars in Oculus, and Oculus in them.</p>
        </div>
        {offered.length > 0 && <AddCalendarMenu items={offered} onError={setError} />}
      </div>

      {calendars != null && groups.length === 0 && (
        <p className="mt-4 text-xs text-muted-foreground">
          Nothing connected yet. A calendar added here shows beside your classes, so you can plan around shifts and other commitments.
        </p>
      )}

      {groups.length > 0 && (
        <>
          {hasRows && (
            <div className={`${CALENDAR_COLUMNS} mt-4 border-b border-border-subtle pb-1.5 text-[11px] text-muted-foreground`}>
              <span>Calendar</span>
              <span>Direction</span>
              <span>Agent sees it</span>
              <span className="text-right">Synced</span>
              <span />
            </div>
          )}
          <div className={!hasRows ? "mt-4 border-t border-border-subtle" : undefined}>
            {groups.map((g) => {
              // None of Oculus's calendars yet: one row makes all three;
              // otherwise each one turned off gets its own.
              const offSlots =
                g.source === "mac" && !macDenied ? EXPORT_SLOTS.filter((s) => !slotRow(g.rows, s)) : [];
              const enableRows =
                offSlots.length === EXPORT_SLOTS.length ? [undefined] : offSlots;
              return (
                <CalendarGroup
                  key={g.source}
                  spec={CALENDAR_SOURCES[g.source]}
                  calendars={g.rows}
                  banner={
                    g.source === "mac" && macDenied && macStatus ? (
                      <MacCalendarDenied status={macStatus} onError={setError} />
                    ) : undefined
                  }
                  footer={
                    enableRows.length > 0
                      ? enableRows.map((slot) => (
                          <ExportEnableRow
                            key={slot ?? "all"}
                            slot={slot}
                            onEnable={() => enableExport(slot)}
                            onError={setError}
                          />
                        ))
                      : undefined
                  }
                  onChange={change}
                  onRemove={remove}
                  onChangeLayers={g.source === "mac" ? changeExportLayers : undefined}
                  onTurnOffExport={g.source === "mac" ? turnOffExport : undefined}
                  onError={setError}
                />
              );
            })}
          </div>
          {hasRows && (
            <p className="mt-2.5 text-[11.5px] text-muted-foreground">
              Imports refresh while Oculus is open, with each sync and from the calendar page's Refresh. Oculus never changes an event in a calendar it did not create.
            </p>
          )}
        </>
      )}

      {error && <p className="mt-2 text-[11.5px] text-destructive">{error}</p>}

      <Toast open={turnedOff != null} onClose={() => setTurnedOff(null)} className="w-auto max-w-full rounded-2xl">
        <div className="flex items-center gap-2.5 py-1.5 pr-1.5 pl-2.5 text-[13px]">
          <CalendarX size={14} className="shrink-0 text-muted-foreground" />
          <span className="text-foreground">
            {turnedOff?.removed
              ? `Removed ${turnedOff.name} from Calendar. Nothing in Oculus changed.`
              : `${turnedOff?.name} is off. Delete it in Calendar.`}
          </span>
          <ToastClose label="Dismiss" />
        </div>
      </Toast>
    </section>
  );
}

/** A patch as the row's columns hold it, for drawing it before the reload. */
function rowPatch(patch: ExternalCalendarPatch): Partial<DbExternalCalendar> {
  const out: Partial<DbExternalCalendar> = {};
  if (patch.name !== undefined) out.name = patch.name;
  if (patch.color !== undefined) out.color = patch.color;
  if (patch.role !== undefined) out.role = patch.role;
  if (patch.agentVisible !== undefined) out.agent_visible = patch.agentVisible ? 1 : 0;
  return out;
}
