import { CalendarBlank, CalendarCheck, CalendarDot, CalendarSlash, CalendarX, FolderSimpleDashed, User } from "@phosphor-icons/react";
import { ProjectIcon } from "../icons/ProjectIcon";
import { TagDot } from "../tags/TagDot";
import type { DueBucket, GroupMark } from "../tasks/taskGroups";
import { TaskGlyph, TaskSubject } from "../tasks/TaskMarks";

const DUE: Record<DueBucket, { icon: typeof CalendarBlank; tone: string }> = {
  overdue: { icon: CalendarX, tone: "text-destructive" },
  today: { icon: CalendarDot, tone: "text-warning" },
  week: { icon: CalendarBlank, tone: "text-warning" },
  later: { icon: CalendarBlank, tone: "text-muted-foreground" },
  earlier: { icon: CalendarCheck, tone: "text-muted-foreground" },
  none: { icon: CalendarSlash, tone: "text-muted-foreground" },
};

/** What a Tasks band draws before its label: the status glyph, the project's
 *  icon, the subject chip, the tag's dot or the due bucket's calendar. */
export function TaskGroupMark({ mark }: { mark: GroupMark }) {
  switch (mark.kind) {
    case "status": return <TaskGlyph variant={mark.variant} size={15} />;
    case "project": return <ProjectIcon project={mark.project} size={15} className="shrink-0" />;
    case "unfiled": return <FolderSimpleDashed size={15} aria-hidden className="shrink-0 text-muted-foreground" />;
    case "subject": return <TaskSubject code={mark.code} />;
    case "personal": return <User size={15} weight="fill" aria-hidden className="shrink-0 text-muted-foreground" />;
    case "tag": return <span className="flex size-[15px] shrink-0 items-center justify-center"><TagDot color={mark.color} /></span>;
    case "untagged": return <span className="flex size-[15px] shrink-0 items-center justify-center"><span className="size-2 rounded-full border border-muted-foreground/60" /></span>;
    case "due": {
      const { icon: Icon, tone } = DUE[mark.bucket];
      return <Icon size={15} aria-hidden className={`shrink-0 ${tone}`} />;
    }
    case "none": return null;
  }
}
