import type { CSSProperties } from "react";
import { User } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { NO_SUBJECT, calendarTone, type CalEvent } from "@/lib/planning/calendar";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";

/**
 * What leads an event's subject line: the subject's icon, `User` for
 * Personal, or for an imported event a dot in its calendar's colour, as
 * Settings → Calendars and Display draw it. The text after it is
 * `subjectCode`, which an imported event fills with its calendar's name.
 */
export function EventSubjectIcon({ event, size, className, personalClassName, personalStyle }: {
  event: Pick<CalEvent, "subjectId" | "subjectCode" | "calendarColor">;
  size: number;
  className?: string;
  /** Personal's icon colour where the line around it is not already muted. */
  personalClassName?: string;
  personalStyle?: CSSProperties;
}) {
  if (event.calendarColor != null) {
    const dot = Math.round(size * 0.7);
    return (
      <span
        aria-hidden
        className={cn("inline-flex shrink-0 items-center justify-center", className)}
        style={{ width: size, height: size }}
      >
        <span className="rounded-full" style={{ width: dot, height: dot, backgroundColor: calendarTone(event.calendarColor) }} />
      </span>
    );
  }
  if (event.subjectId === NO_SUBJECT) {
    return <User size={size} className={cn("shrink-0", className, personalClassName)} style={personalStyle} />;
  }
  return <SubjectIcon code={event.subjectCode} size={size} className={cn("shrink-0", className)} />;
}
