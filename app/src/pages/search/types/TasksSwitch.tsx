import { useRef, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

export type TaskView = "tasks" | "projects";

const VIEWS: { id: TaskView; label: string }[] = [
  { id: "tasks", label: "Tasks" },
  { id: "projects", label: "Projects" },
];

/** The Task page's Tasks | Projects switch: two tabs, a thumb that slides to
 *  the chosen one, and ← → Home End to move between them. */
export function TasksSwitch({
  value,
  onChange,
  counts,
}: {
  value: TaskView;
  onChange: (next: TaskView) => void;
  counts: Record<TaskView, number>;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(e: KeyboardEvent) {
    const at = VIEWS.findIndex((v) => v.id === value);
    const to =
      e.key === "ArrowRight" ? (at + 1) % VIEWS.length
      : e.key === "ArrowLeft" ? (at + VIEWS.length - 1) % VIEWS.length
      : e.key === "Home" ? 0
      : e.key === "End" ? VIEWS.length - 1
      : null;
    if (to === null) return;
    e.preventDefault();
    // Stop here: the page's own handler would read the arrow as a list move.
    e.stopPropagation();
    onChange(VIEWS[to].id);
    tabs.current[to]?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label="Tasks or Projects"
      onKeyDown={onKeyDown}
      className="relative inline-grid grid-cols-2 rounded-full bg-surface p-[3px] shadow-[inset_0_0_0_1px_var(--color-border-subtle)]"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-[3px] left-[3px] w-[calc(50%-3px)] rounded-full bg-card shadow-[0_0_0_1px_var(--color-border),0_1px_2px_rgb(0_0_0/0.06)] transition-transform duration-300 ease-out motion-reduce:transition-none",
          value === "projects" && "translate-x-full",
        )}
      />
      {VIEWS.map((v, i) => (
        <button
          key={v.id}
          ref={(el) => {
            tabs.current[i] = el;
          }}
          type="button"
          role="tab"
          aria-selected={value === v.id}
          tabIndex={value === v.id ? 0 : -1}
          onClick={() => onChange(v.id)}
          className={cn(
            "relative z-10 inline-flex h-7 min-w-[92px] cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-[12.5px] font-semibold outline-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
            value === v.id ? "text-foreground" : "text-ink-700 hover:text-foreground",
          )}
        >
          {v.label}
          <span className="text-[10.5px] font-medium tabular-nums text-ink-700">{counts[v.id]}</span>
        </button>
      ))}
    </div>
  );
}
