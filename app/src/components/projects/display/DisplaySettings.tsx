import { useEffect, useRef } from "react";
import { ArrowDown, ArrowUp, CaretRight, Columns, ListBullets, Rows, TreeView } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { DisplayReset, DisplayRow, Segmented, type DisplayOption } from "@/components/ui/display/DisplayParts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { GROUP_BYS, GROUP_LABELS, isGroupBy } from "../tasks/taskGroups";
import { SORT_KEYS, SORT_LABELS, isSortKey } from "../tasks/taskSort";
import { DEFAULT_DISPLAY, isDefaultDisplay, resetDisplay, type SubtaskLayout, type TaskLayout, type TasksDisplay } from "./settings";

const LAYOUTS: ReadonlyArray<DisplayOption<TaskLayout>> = [
  { value: "table", label: "Table", icon: Rows },
  { value: "board", label: "Board", icon: Columns },
];

const SUBTASKS: ReadonlyArray<DisplayOption<SubtaskLayout>> = [
  { value: "nested", label: "Nested", icon: TreeView },
  { value: "flat", label: "Flat", icon: ListBullets },
];

/**
 * The Display menu's first panel: layout, grouping (with empty groups), how
 * subtasks sit, sort and completed tasks, then a door to the property list.
 * Grouping and subtasks apply to the table; property visibility also
 * controls board cards.
 */
export function DisplaySettings({
  display,
  onChange,
  active,
  onOpenProperties,
  defaults = DEFAULT_DISPLAY,
  showLayout = true,
}: {
  display: TasksDisplay;
  defaults?: TasksDisplay;
  showLayout?: boolean;
  onChange: (next: TasksDisplay) => void;
  /** Whether this panel is the one showing; coming back to it refocuses the
   *  Properties row, which the property panel was opened from. */
  active: boolean;
  onOpenProperties: () => void;
}) {
  const properties = useRef<HTMLButtonElement>(null);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) properties.current?.focus({ preventScroll: true });
    wasActive.current = active;
  }, [active]);
  const table = display.view === "table";
  const SortArrow = display.sort.dir === "asc" ? ArrowUp : ArrowDown;

  return (
    <div className="p-3">
      {showLayout && <DisplayRow label="View">
        <Segmented label="View" options={LAYOUTS} value={display.view} onChange={(view) => onChange({ ...display, view })} />
      </DisplayRow>}

      {table && (
        <DisplayRow label="Grouping">
          <Select
            value={display.group}
            onValueChange={(group) => isGroupBy(group) && onChange({ ...display, group })}
          >
            <SelectTrigger aria-label="Group by" size="sm" className="h-7 w-36 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GROUP_BYS.map((group) => (
                <SelectItem key={group} value={group} className="text-xs">
                  {GROUP_LABELS[group]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </DisplayRow>
      )}

      {table && display.group !== "none" && (
        <DisplayRow label="Show empty groups">
          <Switch aria-label="Show empty groups" checked={display.showEmptyGroups} onCheckedChange={(showEmptyGroups) => onChange({ ...display, showEmptyGroups })} />
        </DisplayRow>
      )}

      {table && (
        <DisplayRow label="Subtasks">
          <Segmented label="Subtasks" options={SUBTASKS} value={display.subtasks} onChange={(subtasks) => onChange({ ...display, subtasks })} />
        </DisplayRow>
      )}

      <DisplayRow label="Sort">
        <div className="flex items-center gap-1.5">
          <Select
            value={display.sort.key}
            onValueChange={(key) => isSortKey(key) && onChange({ ...display, sort: { ...display.sort, key } })}
          >
            <SelectTrigger aria-label="Sort by" size="sm" className="h-7 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORT_KEYS.map((key) => (
                <SelectItem key={key} value={key} className="text-xs">
                  {SORT_LABELS[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            aria-label={display.sort.dir === "asc" ? "Ascending: switch to descending" : "Descending: switch to ascending"}
            onClick={() =>
              onChange({ ...display, sort: { ...display.sort, dir: display.sort.dir === "asc" ? "desc" : "asc" } })
            }
            className="size-7"
          >
            <SortArrow size={12} weight="bold" />
          </Button>
        </div>
      </DisplayRow>

      <DisplayRow label="Show completed">
        <Switch
          aria-label="Show completed tasks"
          checked={display.showCompleted}
          onCheckedChange={(showCompleted) => onChange({ ...display, showCompleted })}
        />
      </DisplayRow>

      <button
        ref={properties}
        type="button"
        onClick={onOpenProperties}
        className="-mx-0.5 flex min-h-9 w-[calc(100%+0.25rem)] cursor-pointer items-center justify-between gap-3 rounded-md px-1.5 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="text-[12.5px] text-foreground">Properties</span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="tabular-nums">{display.properties.length + 1}</span>
          <CaretRight size={11} />
        </span>
      </button>

      <DisplayReset disabled={isDefaultDisplay(display, defaults)} onReset={() => onChange(resetDisplay(defaults))} />
    </div>
  );
}
