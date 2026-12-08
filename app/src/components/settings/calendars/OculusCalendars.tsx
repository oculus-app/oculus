import { useState, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import type { DbExternalCalendar } from "@/lib/db";
import {
  EXPORT_SLOTS,
  NOTES_PAUSED_MESSAGE,
  SLOT_COLOR,
  SLOT_TITLE,
  slotRow,
  type ExportLayer,
  type ExportSlot,
} from "@/lib/planning/calendar";
import { SWITCH_COLUMNS } from "./columns";
import { ExportRowMenu } from "./ExportRowMenu";
import { RowLabel } from "./RowLabel";

/**
 * "Oculus in your calendar": Oculus, Oculus Classes and Oculus Deadlines,
 * always listed, each with a switch that makes or deletes that calendar and
 * a ⋯. While a switch's action runs it shows where it is going and is
 * disabled; the callers resolve either way, so a failure (said on the page's
 * error line) leaves it showing what is true. `denied` replaces the rows.
 */
export function OculusCalendars({ calendars, denied, onTurnOn, onTurnOff, onChangeLayers, onRefresh }: {
  calendars: readonly DbExternalCalendar[];
  denied?: ReactNode;
  onTurnOn: (slot: ExportSlot) => Promise<void>;
  onTurnOff: (calendar: DbExternalCalendar) => Promise<void>;
  onChangeLayers: (calendar: DbExternalCalendar, layers: ExportLayer[]) => void;
  onRefresh: (calendar: DbExternalCalendar) => void;
}) {
  const [pending, setPending] = useState<ReadonlyMap<ExportSlot, boolean>>(new Map());
  const toggle = (slot: ExportSlot, on: boolean) => {
    const row = slotRow(calendars, slot);
    const job = on ? onTurnOn(slot) : row ? onTurnOff(row) : null;
    if (!job) return;
    setPending((p) => new Map(p).set(slot, on));
    void job.finally(() =>
      setPending((p) => {
        const next = new Map(p);
        next.delete(slot);
        return next;
      }),
    );
  };
  return (
    <>
      <h3 className="mt-6 truncate text-[13px] font-semibold text-foreground">Oculus in your calendar</h3>
      <div className="mt-1.5 divide-y divide-border-subtle border-t border-border-subtle">
        {denied ??
          EXPORT_SLOTS.map((slot) => {
            const row = slotRow(calendars, slot);
            const busy = pending.has(slot);
            const on = pending.get(slot) ?? row != null;
            return (
              <div key={slot} data-export-slot={slot} className={`${SWITCH_COLUMNS} py-2`}>
                <RowLabel
                  color={row?.color ?? SLOT_COLOR[slot]}
                  name={SLOT_TITLE[slot]}
                  off={!on}
                  error={row?.last_error}
                  warning={row?.last_error === NOTES_PAUSED_MESSAGE}
                />
                <Switch
                  aria-label={`${SLOT_TITLE[slot]} in Calendar`}
                  checked={on}
                  disabled={busy}
                  onCheckedChange={(next) => toggle(slot, next)}
                />
                <span />
                <ExportRowMenu
                  slot={slot}
                  calendar={busy ? undefined : row}
                  onChangeLayers={(layers) => row && onChangeLayers(row, layers)}
                  onRefresh={() => row && onRefresh(row)}
                />
              </div>
            );
          })}
      </div>
    </>
  );
}
