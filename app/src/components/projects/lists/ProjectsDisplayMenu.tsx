import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, CaretDown, SlidersHorizontal } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PROJECT_GROUP_BYS, PROJECT_GROUP_LABELS, isProjectGroupBy } from "./projectGroups";
import { DEFAULT_PROJECTS_DISPLAY, PROJECT_SORT_KEYS, PROJECT_SORT_LABELS, writeProjectsDisplay,
  type ProjectsDisplay } from "./projectsDisplay";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 px-1">
      <span className="text-[12.5px] text-foreground">{label}</span>
      {children}
    </div>
  );
}

/** The Projects list's Display pill: grouping and sort, in the Tasks page's
 *  `DisplayMenu` shape without its layout and property panels. */
export function ProjectsDisplayMenu({ display, onChange }: {
  display: ProjectsDisplay;
  onChange: (next: ProjectsDisplay) => void;
}) {
  const SortArrow = display.sort.dir === "asc" ? ArrowUp : ArrowDown;
  const isDefault = writeProjectsDisplay(display) === writeProjectsDisplay(DEFAULT_PROJECTS_DISPLAY);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="shrink-0 gap-1.5 font-normal">
          <SlidersHorizontal size={13} className="text-muted-foreground" />
          Display
          <CaretDown size={10} weight="bold" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3">
        <Row label="Grouping">
          <Select value={display.group} onValueChange={group => isProjectGroupBy(group) && onChange({ ...display, group })}>
            <SelectTrigger aria-label="Group by" size="sm" className="h-7 w-32 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROJECT_GROUP_BYS.map(group => (
                <SelectItem key={group} value={group} className="text-xs">{PROJECT_GROUP_LABELS[group]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <Row label="Sort">
          <div className="flex items-center gap-1.5">
            <Select value={display.sort.key}
              onValueChange={key => {
                const picked = PROJECT_SORT_KEYS.find(k => k === key);
                if (picked) onChange({ ...display, sort: { ...display.sort, key: picked } });
              }}>
              <SelectTrigger aria-label="Sort by" size="sm" className="h-7 w-28 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROJECT_SORT_KEYS.map(key => (
                  <SelectItem key={key} value={key} className="text-xs">{PROJECT_SORT_LABELS[key]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" variant="outline" size="icon-xs" className="size-7"
              aria-label={display.sort.dir === "asc" ? "Ascending: switch to descending" : "Descending: switch to ascending"}
              onClick={() => onChange({ ...display, sort: { ...display.sort, dir: display.sort.dir === "asc" ? "desc" : "asc" } })}>
              <SortArrow size={12} weight="bold" />
            </Button>
          </div>
        </Row>
        <div className="mt-1.5 border-t border-border-subtle pt-2 pl-1">
          <button type="button" disabled={isDefault} onClick={() => onChange(DEFAULT_PROJECTS_DISPLAY)}
            className="cursor-pointer rounded text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50">
            Reset defaults
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
