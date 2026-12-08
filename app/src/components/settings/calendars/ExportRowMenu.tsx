import { useState } from "react";
import { ArrowsClockwise, DotsThree, Play, Power } from "@phosphor-icons/react";
import { EventMark } from "@/components/calendar/EventMark";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DbExternalCalendar } from "@/lib/db";
import { LAYERS, parseExportLayers, SLOT_LAYERS, type ExportLayer } from "@/lib/planning/calendar";

/**
 * One of Oculus's calendars' ⋯: a checkbox per layer its slot carries (none
 * for Oculus Deadlines; ticking one never closes it), Refresh now, and Turn
 * off, which deletes that calendar and touches nothing in Oculus.
 */
export function ExportRowMenu({ calendar, onChangeLayers, onRefresh, onTurnOff }: {
  calendar: DbExternalCalendar;
  onChangeLayers: (layers: ExportLayer[]) => void;
  onRefresh?: () => void;
  onTurnOff: () => void;
}) {
  const [open, setOpen] = useState(false);
  const slot = calendar.export_slot ?? "own";
  const chosen = new Set(parseExportLayers(calendar.export_layers, slot));
  const layers = LAYERS.filter((l) => SLOT_LAYERS[slot].includes(l.id));
  const toggle = (layer: ExportLayer) =>
    onChangeLayers(layers.map((l) => l.id).filter((id) => (id === layer) !== chosen.has(id)));
  const closing = (act: () => void) => () => {
    setOpen(false);
    act();
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`${calendar.name} options`} className="text-muted-foreground">
          <DotsThree size={16} weight="bold" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60 p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
        {layers.length > 1 && (
          <div role="group" aria-label={`Layers in ${calendar.name}`} className="mb-1.5 border-b border-border-subtle pb-1.5">
            <span className="block px-2 pt-0.5 pb-1 text-[11px] text-muted-foreground">Layers</span>
            {layers.map((l) => (
              <label
                key={l.id}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] text-foreground transition-colors hover:bg-accent"
              >
                <Checkbox checked={chosen.has(l.id)} onCheckedChange={() => toggle(l.id)} />
                <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
                  {l.id === "lecture" ? (
                    <Play size={10} weight="fill" />
                  ) : (
                    <EventMark kind={l.id} color="currentColor" size={l.id === "class" ? 11 : 10} />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate">{l.label}</span>
                {l.id === "note" && <span className="shrink-0 text-[11px] text-muted-foreground">Both ways</span>}
              </label>
            ))}
          </div>
        )}
        <div className="flex flex-col">
          {onRefresh && (
            <Button variant="ghost" size="sm" onClick={closing(onRefresh)} className="w-full justify-start">
              <ArrowsClockwise size={13} />
              Refresh now
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={closing(onTurnOff)}
            className="w-full justify-start text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Power size={13} />
            Turn off
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
