import { useState } from "react";
import { ArrowsClockwise, DotsThree } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DbExternalCalendar } from "@/lib/db";
import {
  LAYERS,
  parseExportLayers,
  SLOT_LAYERS,
  SLOT_TITLE,
  type ExportLayer,
  type ExportSlot,
} from "@/lib/planning/calendar";

/**
 * One of Oculus's calendars' ⋯: a checkbox per layer its slot carries when
 * it carries more than one (ticking one never closes it), then Refresh now.
 * The row's switch turns it off. With no `calendar` (the slot is off) the ⋯
 * is there but disabled.
 */
export function ExportRowMenu({ slot, calendar, onChangeLayers, onRefresh }: {
  slot: ExportSlot;
  calendar?: DbExternalCalendar;
  onChangeLayers: (layers: ExportLayer[]) => void;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const name = SLOT_TITLE[slot];
  const chosen = new Set(calendar ? parseExportLayers(calendar.export_layers, slot) : []);
  const layers = LAYERS.filter((l) => SLOT_LAYERS[slot].includes(l.id));
  const toggle = (layer: ExportLayer) =>
    onChangeLayers(layers.map((l) => l.id).filter((id) => (id === layer) !== chosen.has(id)));
  return (
    <Popover open={open && calendar != null} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`${name} options`}
          disabled={!calendar}
          className="text-muted-foreground"
        >
          <DotsThree size={16} weight="bold" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-52 p-1.5" onOpenAutoFocus={(e) => e.preventDefault()}>
        {layers.length > 1 && (
          <div role="group" aria-label={`Layers in ${name}`} className="mb-1 border-b border-border-subtle pb-1">
            {layers.map((l) => (
              <label
                key={l.id}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] text-foreground transition-colors hover:bg-accent"
              >
                <Checkbox checked={chosen.has(l.id)} onCheckedChange={() => toggle(l.id)} />
                <span className="min-w-0 flex-1 truncate">{l.label}</span>
              </label>
            ))}
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setOpen(false);
            onRefresh();
          }}
          className="h-7 w-full justify-start px-2 font-normal"
        >
          <ArrowsClockwise size={13} />
          Refresh now
        </Button>
      </PopoverContent>
    </Popover>
  );
}
