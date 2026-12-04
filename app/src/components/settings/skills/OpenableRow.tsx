import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { SKILL_COLS } from "./parts";

/** A row whose open action is a button laid over the whole row, under its
 *  cells, so the switch beside it is never a button inside a button. The
 *  cells let clicks through to it, except the agent marks (their tooltips)
 *  and the switch. */
export function OpenableRow({
  label,
  expanded,
  onOpen,
  children,
}: {
  label: string;
  expanded?: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn(SKILL_COLS, "relative py-2 transition-colors hover:bg-surface/60")}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={expanded}
        onClick={onOpen}
        className="absolute inset-0 cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/25"
      />
      {children}
    </div>
  );
}

/** Cells over an `OpenableRow` pass clicks through to it. */
export const PASS = "pointer-events-none relative";
export const CATCH = "pointer-events-auto";
