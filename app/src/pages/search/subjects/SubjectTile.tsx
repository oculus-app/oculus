import { useContext } from "react";
import { displayCode, displayName } from "@/lib/format/format";
import type { Subject } from "@/lib/db";
import { useSubjectColor } from "@/stores/planning/subjectIconStore";
import { NavStop } from "../NavRow";

/**
 * One subject in the grid: its own colour as the left edge, its code, its
 * name and, when there are some, how many files are new. A real button, like
 * a `NavRow`, so the arrows move real focus and the hover and focus look is
 * `styles/search.css`'s.
 */
export function SubjectTile({
  index,
  subject,
  fresh,
  href,
  onOpen,
}: {
  index: number;
  subject: Subject;
  fresh: number;
  href: string;
  onOpen: (newTab: boolean) => void;
}) {
  const { stop, setStop } = useContext(NavStop);
  const color = useSubjectColor(subject.code);
  const code = displayCode(subject.code);
  const name = displayName(subject.name, subject.code);
  return (
    <button
      type="button"
      data-nav
      data-tab-href={href}
      tabIndex={index === stop ? 0 : -1}
      aria-label={`${code} ${name}${fresh > 0 ? `, ${fresh} new ${fresh === 1 ? "file" : "files"}` : ""}`}
      onFocus={() => setStop(index)}
      onClick={(e) => onOpen(e.metaKey || e.ctrlKey)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          onOpen(true);
        }
      }}
      className="sr-row relative flex min-w-0 flex-col gap-[3px] overflow-hidden rounded-xl bg-card py-[11px] pl-[18px] pr-3 text-left shadow-[0_0_0_1px_var(--color-border)] outline-none"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: color }} />
      <span className="sr-title block truncate font-display text-[13px] font-semibold text-foreground">{code}</span>
      <span className="sr-sub line-clamp-2 text-[12px] leading-snug text-ink-700">{name}</span>
      {fresh > 0 && (
        <span className="sr-sub mt-1 flex items-center gap-1.5 text-[11px] text-ink-700">
          <span aria-hidden className="size-1.5 rounded-full bg-brand" />
          {fresh} new {fresh === 1 ? "file" : "files"}
        </span>
      )}
    </button>
  );
}
