import { X } from "@phosphor-icons/react";
import { fmtRange } from "@/lib/lectures/media";
import type { LectureMark } from "@/lib/lectures/mark";

/** One row under the dock's tabs saying what is marked: the phrase, its range,
 *  Back to match and ×. Back to match and × always show; the phrase takes the
 *  rest, cut with an ellipsis and never wrapped, and the range is the first
 *  thing dropped when the dock is narrow (a container query on the row). */
export function MatchChip({
  mark,
  onBack,
  onClear,
}: {
  mark: LectureMark;
  onBack: () => void;
  onClear: () => void;
}) {
  const range = fmtRange(mark.from, mark.to);
  return (
    <div className="@container/match mx-1.5 mt-1.5 shrink-0">
      <div className="flex h-6 items-center gap-1.5 rounded-full bg-brand-muted pl-2 pr-1 text-[11px] text-brand">
        <span className="min-w-0 truncate font-medium" title={mark.phrase}>
          {mark.phrase ? `Matched: ${mark.phrase}` : "Matched"}
        </span>
        <span className="hidden shrink-0 whitespace-nowrap tabular-nums opacity-85 @[24rem]/match:inline">
          · {range}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onBack}
          className="shrink-0 whitespace-nowrap rounded-full px-1.5 py-px transition-colors hover:bg-brand/15 focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand"
        >
          Back to match
        </button>
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear match marking"
          className="grid size-4 shrink-0 place-items-center rounded-full transition-colors hover:bg-brand/15 focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand"
        >
          <X size={10} weight="bold" />
        </button>
      </div>
    </div>
  );
}
