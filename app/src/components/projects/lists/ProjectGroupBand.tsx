import type { ReactNode } from "react";
import { CalendarBlank, CaretDown, User } from "@phosphor-icons/react";
import { Fold } from "@/components/ui/Fold";
import { cn } from "@/lib/utils";
import { TaskSubject } from "../tasks/TaskMarks";
import { ProjectStatusGlyph } from "./ProjectCells";
import type { GroupMark } from "./projectGroups";

function Mark({ mark }: { mark: GroupMark }) {
  switch (mark.kind) {
    case "subject": return <TaskSubject code={mark.code} />;
    case "personal": return <User size={16} weight="fill" aria-hidden className="shrink-0 text-muted-foreground" />;
    case "status": return <ProjectStatusGlyph status={mark.status} size={16} />;
    case "month": return <CalendarBlank size={16} weight="fill" aria-hidden className="shrink-0 text-muted-foreground" />;
    case "none": return null;
  }
}

/**
 * One group of the Projects list under a band that sticks to the top while
 * its rows scroll, as Settings → Skills and MCP's `Group` does: the fill, the
 * display font, a mark and a count pill set it apart from the rows.
 */
export function ProjectGroupBand({ label, mark, count, open, onToggle, children }: {
  label: string;
  mark: GroupMark;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={label}>
      <button type="button" aria-expanded={open} onClick={onToggle}
        className="sticky top-0 z-10 flex h-9 w-full cursor-pointer items-center gap-2.5 border-b border-border bg-surface-raised pr-5 pl-5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/25">
        <CaretDown size={10} weight="bold" aria-hidden
          className={cn("pointer-events-none absolute left-[5px] shrink-0 text-muted-foreground transition-transform will-change-transform", !open && "-rotate-90")} />
        <Mark mark={mark} />
        <span className="min-w-0 truncate font-display text-[12.5px] font-semibold text-foreground">{label}</span>
        <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-foreground/10 px-1.5 text-[10.5px] font-medium text-foreground/80 tabular-nums">
          {count}
        </span>
      </button>
      <Fold open={open}>
        <div className="divide-y divide-border-subtle border-b border-border-subtle">{children}</div>
      </Fold>
    </section>
  );
}
