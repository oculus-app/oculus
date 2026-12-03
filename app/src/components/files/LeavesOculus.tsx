import { ArrowSquareOut } from "@phosphor-icons/react";
import { leavesOculus } from "@/lib/files/kinds";
import { cn } from "@/lib/utils";

/** What the marker means, as its title and its accessible name. */
export const LEAVES_OCULUS = "Opens outside Oculus";

/**
 * The ↗ after a file's name in a list, a card or a chip: opening it ends on
 * the no-viewer page, whose button hands it to another app, so the student
 * can tell before the click. Decided from the kind alone (`leavesOculus`);
 * see docs/ui.md, "A file that opens outside Oculus is marked".
 */
export function LeavesOculus({ name, className }: { name: string; className?: string }) {
  return leavesOculus(name) ? <LeavesOculusMark className={className} /> : null;
}

/** The marker itself, for a row whose every open leaves the app (a download
 *  saved outside the library). */
export function LeavesOculusMark({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label={LEAVES_OCULUS}
      title={LEAVES_OCULUS}
      className={cn("inline-flex shrink-0 text-muted-foreground", className)}
    >
      <ArrowSquareOut size={12} aria-hidden />
    </span>
  );
}
