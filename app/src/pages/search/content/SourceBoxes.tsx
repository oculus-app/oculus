import type { SourceId } from "@/lib/search/courseContent";
import { canUntick, LAST_SOURCE_TIP, SOURCES } from "@/lib/search/contentSources";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { Slots } from "./useCourseContent";

/** What a box's count says: how many rows, "…" while it searches, "!" when it
 *  failed, "–" when it was never searched for this query. */
function countOf(slot: Slots[SourceId], rows: number | undefined): { text: string; bad: boolean } {
  if (!slot) return { text: "–", bad: false };
  if (slot.status === "loading") return { text: "…", bad: false };
  if (slot.status === "error") return { text: "!", bad: true };
  return { text: String(rows ?? 0), bad: false };
}

/**
 * The four sources as real tick boxes: all ticked at first, each with its
 * count. Tab reaches them and Space toggles. The last one ticked is disabled,
 * with the reason as its tooltip and a line under the boxes.
 */
export function SourceBoxes({
  ticked,
  slots,
  counts,
  onToggle,
}: {
  ticked: readonly SourceId[];
  slots: Slots;
  /** Rows each group shows now (after the Subject pill). */
  counts: Partial<Record<SourceId, number>>;
  onToggle: (id: SourceId) => void;
}) {
  const only = ticked.length === 1;
  return (
    <>
      <fieldset className="m-0 mt-2.5 flex min-w-0 flex-wrap gap-1.5 border-0 p-0 px-1">
        <legend className="sr-only">Sources to search</legend>
        {SOURCES.map(({ id, label }) => {
          const on = ticked.includes(id);
          const locked = !canUntick(ticked, id);
          const count = countOf(slots[id], counts[id]);
          const box = (
            <label
              className={cn(
                "inline-flex h-7 items-center gap-[7px] rounded-full bg-card pl-[9px] pr-[5px] text-[12px] shadow-[0_0_0_1px_var(--color-border)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand",
                locked ? "cursor-not-allowed" : "cursor-pointer hover:bg-accent",
                on ? "text-foreground" : "text-ink-700",
              )}
            >
              <input
                type="checkbox"
                checked={on}
                disabled={locked}
                aria-describedby={locked ? "search-source-note" : undefined}
                onChange={() => onToggle(id)}
                className="m-0 size-3.5 accent-brand"
              />
              {label}
              <span
                aria-label={count.bad ? "failed" : undefined}
                className={cn(
                  "inline-grid h-[18px] min-w-[18px] place-items-center rounded-full px-[5px] text-[10.5px] tabular-nums",
                  count.bad ? "bg-tag-rose-soft font-bold text-tag-rose-text" : "bg-surface text-ink-700",
                )}
              >
                {count.text}
              </span>
            </label>
          );
          return locked ? (
            <Tooltip key={id}>
              <TooltipTrigger asChild>{box}</TooltipTrigger>
              <TooltipContent>{LAST_SOURCE_TIP}</TooltipContent>
            </Tooltip>
          ) : (
            <span key={id}>{box}</span>
          );
        })}
      </fieldset>
      {only && (
        <p id="search-source-note" className="px-2.5 pt-1.5 text-[11.5px] text-ink-700">
          At least one source stays ticked, so the last box is locked.
        </p>
      )}
    </>
  );
}
