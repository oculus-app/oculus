import { CaretDown, CaretUp } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { sortByHeader } from "../display/settings";
import type { TaskSort } from "../tasks/taskSort";
import { COLUMNS, type ColumnId } from "./tasksColumns";

/** The Tasks table's column labels, after the selection slot's empty cell; a
 *  sortable one sets Display's sort. */
export function TaskTableHeaders({ columns, sort: selectedSort, onSort }: {
  columns: readonly ColumnId[];
  sort: TaskSort;
  onSort: (sort: TaskSort) => void;
}) {
  return <><span aria-hidden />{columns.map((id) => {
    const { label, sort, wide } = COLUMNS[id];
    const hides = wide && "task-col-wide";
    if (sort == null) {
      return <span key={id} className={cn("truncate text-xs text-muted-foreground", hides)}>{label}</span>;
    }
    const current = selectedSort.key === sort;
    const Caret = selectedSort.dir === "asc" ? CaretUp : CaretDown;
    return (
      <button
        key={id}
        type="button"
        aria-label={`Sort by ${label}`}
        onClick={() => onSort(sortByHeader(selectedSort, sort))}
        className={cn(
          "flex min-w-0 cursor-pointer items-center gap-1 text-left text-xs transition-colors",
          current ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          hides,
        )}
      >
        <span className="truncate">{label}</span>
        {current && <Caret size={9} weight="bold" className="shrink-0" />}
      </button>
    );
  })}</>;
}
