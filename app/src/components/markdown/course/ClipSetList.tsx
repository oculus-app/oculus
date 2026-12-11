import type { KeyboardEvent } from "react";
import type { Lecture } from "@/lib/db";
import { fmtClockSecs } from "@/lib/lectures/media";
import { ClipSetRow } from "./ClipSetRow";
import type { ClipItem } from "./refs";

/** A clip in a set, with its lecture row (undefined while not known). */
export interface SetRow {
  item: ClipItem;
  lecture: Lecture | undefined;
}

/** The most rows the list holds beside the frame: its 24px heading, 8px and
 *  48px rows within the figure's 362px. More go below. */
export const LIST_BESIDE_ROWS = 6;

const MOVES: Record<string, (i: number, n: number) => number> = {
  ArrowDown: (i, n) => Math.min(n - 1, i + 1),
  ArrowUp: (i) => Math.max(0, i - 1),
  Home: () => 0,
  End: (_, n) => n - 1,
};

/**
 * A set's clips, in the reply's order, under "3 clips · 5:21": one button
 * per row, the clip in the frame marked. The arrow keys, Home and End move
 * between rows; Enter or Space picks.
 */
export function ClipSetList({
  rows,
  current,
  playing,
  onPick,
  className,
}: {
  rows: SetRow[];
  /** The key of the clip in the frame. */
  current: string;
  playing: boolean;
  onPick: (row: SetRow) => void;
  className?: string;
}) {
  const total = rows.reduce((sum, { item }) => sum + (item.ref.to - item.ref.from), 0);
  const onKeyDown = (e: KeyboardEvent<HTMLOListElement>) => {
    const move = MOVES[e.key];
    if (!move || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-clip-row]")];
    const i = buttons.indexOf(e.target as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    buttons[move(i, buttons.length)].focus();
  };
  return (
    <div data-clip-list className={className}>
      <div className="flex h-6 items-center px-1.5 text-[11.5px] text-muted-foreground tabular-nums">
        {rows.length} clips · {fmtClockSecs(total)}
      </div>
      <ol className="mt-2" onKeyDown={onKeyDown}>
        {rows.map((row) => (
          <li key={row.item.key}>
            <ClipSetRow
              clip={row.item.ref}
              lecture={row.lecture}
              current={row.item.key === current}
              playing={playing && row.item.key === current}
              onPick={() => onPick(row)}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}
