import { Play } from "@phosphor-icons/react";
import { EventMark } from "@/components/calendar/EventMark";
import { DisplayButton, DisplayReset, DisplayRow, Segmented } from "@/components/ui/display/DisplayParts";
import { ToggleChip } from "@/components/ui/filter/ChipRow";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { TagDot } from "@/components/projects/tags/TagDot";
import type { TagColor } from "@/lib/planning/projects";
import {
  CAL_VIEWS,
  LAYERS,
  isDefaultCalDisplay,
  resetCalDisplay,
  type CalDisplay,
} from "@/lib/planning/calendar";

/** Views that draw the hour grid, where 24 hours means something. */
const GRID_VIEWS: ReadonlySet<CalDisplay["view"]> = new Set(["week", "day"]);

/** An imported calendar as Display lists it. */
export interface DisplayCalendar {
  id: number;
  name: string;
  color: TagColor;
}

/**
 * The Display pill: the view, the layers (each a toggle chip with the mark
 * the grid draws it with), then each imported calendar as a chip in its
 * colour, 24 hours on the grid views, and a reset that leaves the subject
 * filter alone. `open` + `onOpenChange` come from `useToolbarMenus`.
 */
export function CalendarDisplayMenu({ display, calendars, onChange, open, onOpenChange }: {
  display: CalDisplay;
  /** Calendars set to Import; the group shows only when there is one. */
  calendars: readonly DisplayCalendar[];
  onChange: (next: CalDisplay) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <DisplayButton />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <DisplayRow label="View">
          <Segmented label="View" options={CAL_VIEWS} value={display.view} onChange={(view) => onChange({ ...display, view })} />
        </DisplayRow>

        <div className="px-1 pt-1.5 pb-2">
          <span className="mb-1.5 block text-[12.5px] text-foreground">Show</span>
          <div role="group" aria-label="Layers" className="flex flex-wrap gap-1.5">
            {LAYERS.map((l) => {
              const on = !display.hidden.includes(l.id);
              return (
                <ToggleChip
                  key={l.id}
                  selected={on}
                  onClick={() =>
                    onChange({ ...display, hidden: on ? [...display.hidden, l.id] : display.hidden.filter((k) => k !== l.id) })
                  }
                >
                  {l.id === "lecture" ? (
                    <Play size={10} weight="fill" />
                  ) : (
                    <EventMark kind={l.id} color="currentColor" size={l.id === "class" ? 11 : 10} />
                  )}
                  {l.label}
                </ToggleChip>
              );
            })}
          </div>
        </div>

        {calendars.length > 0 && (
          <div className="px-1 pt-0.5 pb-2">
            <span className="mb-1.5 block text-[12.5px] text-foreground">Calendars</span>
            <div role="group" aria-label="Calendars" className="flex flex-wrap gap-1.5">
              {calendars.map((c) => {
                const hidden = display.hiddenCalendars;
                const on = !hidden.includes(c.id);
                return (
                  <ToggleChip
                    key={c.id}
                    selected={on}
                    onClick={() =>
                      onChange({ ...display, hiddenCalendars: on ? [...hidden, c.id] : hidden.filter((id) => id !== c.id) })
                    }
                  >
                    <TagDot color={c.color} />
                    {c.name}
                  </ToggleChip>
                );
              })}
            </div>
          </div>
        )}

        {GRID_VIEWS.has(display.view) && (
          <DisplayRow label="Show all 24 hours" hint="Off fits the grid to the hours in use">
            <Switch
              aria-label="Show all 24 hours"
              checked={display.fullDay}
              onCheckedChange={(fullDay) => onChange({ ...display, fullDay })}
            />
          </DisplayRow>
        )}

        <DisplayReset disabled={isDefaultCalDisplay(display)} onReset={() => onChange(resetCalDisplay(display))} />
      </PopoverContent>
    </Popover>
  );
}
