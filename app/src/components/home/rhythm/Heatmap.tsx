import { useRef, type KeyboardEvent } from "react";
import {
  HEAT_CELL,
  HEAT_GAP,
  addDays,
  dayKey,
  fmtUsage,
  heatLevel,
  type UsageDay,
  type weekColumns,
} from "@/lib/activity/usage";
import { displayLocale } from "@/lib/format/locale";
import { cn } from "@/lib/utils";

/** Heat steps 0–4 as tints of the brand over the panel. */
export const HEAT = ["bg-surface-raised", "bg-brand/25", "bg-brand/50", "bg-brand/75", "bg-brand"];

const DAY_LABELS = ["Mon", "", "Wed", "", "Fri", "", "Sun"];

/** A key's move through the grid, in days: a row is a weekday, a column a week. */
const STEP: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };

/**
 * Active time per day as a grid of buttons, a week per column, today last.
 * One cell is selected, ringed, and holds the grid's one tab stop; the arrow
 * keys move it a day (up, down) or a week (left, right) within the weeks
 * shown, and a click picks a day. Today's cell is outlined until it has time.
 */
export function Heatmap({
  weeks,
  days,
  today,
  selected,
  onSelect,
}: {
  weeks: ReturnType<typeof weekColumns>;
  days: Map<string, UsageDay>;
  today: string;
  selected: string;
  onSelect: (key: string) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const first = weeks[0]?.[0]?.key ?? today;
  const studied = weeks.flat().filter((d) => d && (days.get(d.key)?.active ?? 0) > 0).length;

  // A month's name over the first column that starts in it.
  const months: { col: number; name: string }[] = [];
  weeks.forEach((week, col) => {
    const head = week[0];
    if (!head) return;
    if (col === 0 || head.date.getDate() <= 7) {
      months.push({ col, name: head.date.toLocaleDateString(displayLocale, { month: "short" }) });
    }
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const step = STEP[e.key];
    if (!step) return;
    e.preventDefault();
    const [y, m, d] = selected.split("-").map(Number);
    const next = dayKey(addDays(new Date(y, m - 1, d), step));
    if (next > today || next < first) return;
    onSelect(next);
    grid.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus();
  };

  return (
    <div>
      <div
        className="relative ml-8 h-5 text-[12px] text-muted-foreground"
        style={{ width: weeks.length * (HEAT_CELL + HEAT_GAP) - HEAT_GAP }}
        aria-hidden
      >
        {/* A month starting in the last two weeks has no room after its column:
            its name ends at the grid's edge instead. */}
        {months.map((m) => (
          <span
            key={m.col}
            className="absolute whitespace-nowrap"
            style={m.col >= weeks.length - 2 ? { right: 0 } : { left: m.col * (HEAT_CELL + HEAT_GAP) }}
          >
            {m.name}
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <div
          className="grid w-6 shrink-0 text-[11px] text-muted-foreground"
          style={{ gridTemplateRows: `repeat(7, ${HEAT_CELL}px)`, rowGap: HEAT_GAP }}
          aria-hidden
        >
          {DAY_LABELS.map((l, i) => (
            <span key={i} className="leading-3">
              {l}
            </span>
          ))}
        </div>
        <div
          ref={grid}
          role="group"
          aria-label={`Days studied in the last ${weeks.length} weeks: ${studied}. Pick a day to see what you studied.`}
          onKeyDown={onKeyDown}
          className="grid grid-flow-col"
          style={{ gridTemplateRows: `repeat(7, ${HEAT_CELL}px)`, gridAutoColumns: `${HEAT_CELL}px`, gap: HEAT_GAP }}
        >
          {weeks.flat().map((d, i) => {
            if (!d) return <span key={`empty-${i}`} />;
            const seconds = days.get(d.key)?.active ?? 0;
            const on = d.key === selected;
            const label = `${d.date.toLocaleDateString(displayLocale, { weekday: "short", day: "numeric", month: "short" })}: ${seconds > 0 ? fmtUsage(seconds) : "no study"}`;
            return (
              <button
                key={d.key}
                type="button"
                data-day={d.key}
                aria-pressed={on}
                aria-label={label}
                tabIndex={on ? 0 : -1}
                onClick={() => onSelect(d.key)}
                className={cn(
                  "size-3 cursor-pointer rounded-[3px] outline-none hover:shadow-[0_0_0_1.5px_var(--color-foreground)] focus-visible:ring-2 focus-visible:ring-ring",
                  d.key === today && seconds === 0
                    ? "shadow-[inset_0_0_0_1.5px_var(--color-brand)]"
                    : HEAT[heatLevel(seconds)],
                  on && "shadow-[0_0_0_2px_var(--color-card),0_0_0_3.5px_var(--color-foreground)] hover:shadow-[0_0_0_2px_var(--color-card),0_0_0_3.5px_var(--color-foreground)]",
                )}
              />
            );
          })}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[12px] text-muted-foreground">
        <span>Pick a day to see what you studied.</span>
        <span className="flex items-center gap-1" aria-hidden>
          Less
          {HEAT.map((c) => (
            <span key={c} className={cn("size-3 rounded-[3px]", c)} />
          ))}
          More
        </span>
      </div>
    </div>
  );
}
