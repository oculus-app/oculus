import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Focus ring for Home's own buttons and links, matching `button.tsx`. */
export const FOCUS = "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

/**
 * One of Home's blocks: a `surface` panel one tone step off the card, no
 * border, a Manrope title with an optional action at its right.
 */
export function Panel({
  title,
  action,
  className,
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("min-w-0 rounded-2xl bg-surface p-5 @min-[640px]/home:p-6", className)}>
      <div className="mb-4 flex min-h-6 items-center justify-between gap-3">
        <h2 className="font-display text-[15px] font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A quiet "Calendar ›"-style link in a panel's header. */
export function PanelLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "-mr-2 flex h-8 items-center gap-0.5 rounded-full px-2 text-[13px] text-muted-foreground transition-colors hover:text-foreground",
        FOCUS,
      )}
    >
      {children}
    </button>
  );
}
