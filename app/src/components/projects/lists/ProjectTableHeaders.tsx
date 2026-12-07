import { CaretDown, CaretUp } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { sortByHeader } from "../display/settings";
import type { TaskSort } from "../tasks/taskSort";
import { PROJECT_COLUMNS } from "./projectColumns";

/** The Projects list's column labels; Name, Due and Updated sort on a click. */
export function ProjectTableHeaders({ sort: selected, onSort }: { sort: TaskSort; onSort: (sort: TaskSort) => void }) {
  return <>{PROJECT_COLUMNS.map(({ id, label, sort }) => {
    if (sort == null) return <span key={id} className="truncate text-[11px] font-medium text-muted-foreground">{label}</span>;
    const current = selected.key === sort;
    const Caret = selected.dir === "asc" ? CaretUp : CaretDown;
    return <button key={id} type="button" aria-label={`Sort by ${label}`} onClick={() => onSort(sortByHeader(selected, sort))}
      className={cn("flex min-w-0 cursor-pointer items-center gap-1 text-left text-[11px] font-medium transition-colors",
        current ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
      <span className="truncate">{label}</span>
      {current && <Caret size={9} weight="bold" className="shrink-0" />}
    </button>;
  })}</>;
}
