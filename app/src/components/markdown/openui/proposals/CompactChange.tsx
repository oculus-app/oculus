import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { displayCode, fmtTime, sqliteUtcToMs } from "@/lib/format/format";
import { isEndOfDay } from "@/lib/format/dueLabel";
import { displayLocale } from "@/lib/format/locale";
import { TagDot } from "@/components/projects/tags/TagDot";
import { tagColorLabel } from "@/components/projects/tags/tagColors";
import { isTagColor } from "@/lib/planning/projects/tags";
import type { RevisionTopic } from "@/lib/revision/types";
import { fieldLabel, MARKDOWN_FIELDS } from "./Fields";
import { CHIP, SubjectLabel } from "./SubjectLabel";
import { dateShift, displayValue, Updated } from "./ProposalParts";
import { topicNames } from "./RevisionFields";
import { object, type Row } from "./model";

export const DATE_FIELDS = new Set(["due", "starts", "start", "end"]);
const LIST_FIELDS = new Set(["tags", "files", "topic", "topics"]);
/** Too long for one line: the compact row says only that it changed. */
const LONG_FIELDS = new Set([...MARKDOWN_FIELDS, "program", "options", "rubric", "state"]);

/** A stored date as a local day, and whether its time is worth saying: the
 *  pickers' 23:59 default is not, as the Tasks list's `dueLabel` reads it. */
function day(value: unknown): { d: Date; timed: boolean } | null {
  if (typeof value !== "string") return null;
  const only = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value);
  if (only) return { d: new Date(Number(only[1]), Number(only[2]) - 1, Number(only[3])), timed: false };
  const ms = sqliteUtcToMs(value);
  if (ms == null) return null;
  const d = new Date(ms);
  return { d, timed: !isEndOfDay(d) };
}

function label({ d, timed }: { d: Date; timed: boolean }, month: boolean, now: Date): string {
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", ...(month && { month: "short" }) };
  if (month && d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  const text = d.toLocaleDateString(displayLocale, opts);
  return timed ? `${text}, ${fmtTime(d.getTime())}` : text;
}

/** "9 → 16 Dec", "28 Nov → 5 Dec", "9 Dec, 9:00 am → 16 Dec": the old side
 *  drops the month (and year) the new side repeats, unless it has a time. */
export function dateRange(from: unknown, to: unknown, now = new Date()): [string, string] {
  const a = day(from), b = day(to);
  if (!a || !b) return [displayValue(from, "due"), displayValue(to, "due")];
  const shared = !a.timed && a.d.getMonth() === b.d.getMonth() && a.d.getFullYear() === b.d.getFullYear();
  return [label(a, !shared, now), label(b, true, now)];
}

/** One field's change as the compact line words it, before any markup. */
export type CompactPart =
  | { key: string; type: "date"; label: string; from: string; to: string; shift: string | null }
  | { key: string; type: "added"; label: string; value: string }
  | { key: string; type: "removed"; label: string; value: string }
  | { key: string; type: "long"; label: string }
  | { key: string; type: "value"; label: string; from: unknown; to: unknown };

/** The compact line's parts, in the order the agent wrote the fields. */
export function compactParts(row: Row, fields: Row, now = new Date()): CompactPart[] {
  const from = object(row.from);
  return Object.entries(fields).flatMap(([key, value]): CompactPart[] => {
    const before = from[key];
    const name = fieldLabel(key);
    if (DATE_FIELDS.has(key)) {
      const [old, next] = dateRange(before, value, now);
      return [{ key, type: "date", label: name, from: old, to: next, shift: dateShift(before, value) }];
    }
    if (LIST_FIELDS.has(key) && (Array.isArray(value) || Array.isArray(before))) {
      const old = Array.isArray(before) ? before.map(String) : [];
      const next = Array.isArray(value) ? value.map(String) : [];
      return [
        ...next.filter((v) => !old.includes(v)).map((v) => ({ key: `+${key}:${v}`, type: "added" as const, label: name, value: v })),
        ...old.filter((v) => !next.includes(v)).map((v) => ({ key: `-${key}:${v}`, type: "removed" as const, label: name, value: v })),
      ];
    }
    if (LONG_FIELDS.has(key)) return [{ key, type: "long", label: name }];
    return [{ key, type: "value", label: name, from: before, to: value }];
  });
}

/**
 * Under 31rem of card (`@container/proposal`), a change row's fields as one
 * line: "Due 9 → 16 Dec +7 days · + Assignment". The old value is muted and
 * struck, the new one in the foreground, as the full row draws them. A new
 * value is a button that opens the row's editor (`onEdit`), the one its pencil
 * opens. Wider cards hide it and draw the full field list.
 */
export function CompactChange({ row, fields, previous, columns, topics, on, disabled, onEdit }: {
  row: Row; fields: Row; previous?: Row; columns: Row[]; topics: RevisionTopic[]; on: boolean; disabled: boolean; onEdit: () => void;
}) {
  const changed = (key: string) => previous && JSON.stringify(object(previous.to)[key]) !== JSON.stringify(fields[key]) ? <Updated label={`Updated ${key}`} /> : null;
  const edit = (text: ReactNode, name: string) => (
    <button type="button" disabled={disabled} onClick={onEdit} aria-label={`Edit new ${name.toLowerCase()}`}
      className={cn("-mx-1 inline-flex min-w-0 items-center gap-1 rounded px-1 tabular-nums enabled:cursor-pointer enabled:hover:bg-surface", on && "font-medium text-foreground")}>
      {text}
    </button>
  );
  const struck = "min-w-0 truncate text-muted-foreground line-through decoration-muted-foreground/50";
  const show = (key: string, value: unknown): ReactNode => {
    if (value == null || value === "") return "none";
    if (key === "column") return String(columns.find((c) => c.id === value)?.name ?? displayValue(value, key));
    if (key === "topic_ids") return topicNames(value, topics);
    if (key === "color" && isTagColor(value)) return <><TagDot color={value} />{tagColorLabel(value)}</>;
    if (key === "subject" && typeof value === "string") return <SubjectLabel code={value} />;
    return displayValue(value, key);
  };
  const parts = compactParts(row, fields).map((part): ReactNode => {
    if (part.type === "date") return <span key={part.key} className="inline-flex min-w-0 items-center gap-1">
      <span className="text-muted-foreground">{part.label}</span>{changed(part.key)}
      <span className={cn(struck, "tabular-nums")}>{part.from}</span>
      <span className="text-muted-foreground">→</span>
      {edit(part.to, part.label)}
      {part.shift && <span className={cn(CHIP, "h-[18px] shrink-0 px-1.5 text-[11px] tabular-nums")}>{part.shift}</span>}
    </span>;
    if (part.type === "added") return <span key={part.key} className={cn("min-w-0 truncate", on && "font-medium text-foreground")}>+ {part.value}</span>;
    if (part.type === "removed") return <span key={part.key} className={struck}>{part.value}</span>;
    if (part.type === "long") return <span key={part.key} className="inline-flex items-center gap-1">{changed(part.key)}{edit(`${part.label} changed`, part.label)}</span>;
    const old = part.key === "subject" && typeof part.from === "string" ? displayCode(part.from) : show(part.key, part.from);
    return <span key={part.key} className="inline-flex min-w-0 items-center gap-1">
      <span className="text-muted-foreground">{part.label}</span>{changed(part.key)}
      {!(part.from == null && row.from == null) && <><span className={struck}>{old}</span><span className="text-muted-foreground">→</span></>}
      {edit(show(part.key, part.to), part.label)}
    </span>;
  });
  return <div className="mt-0.5 hidden min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-5 @max-[31rem]/proposal:flex">
    {parts.flatMap((p, i) => (i ? [<span key={`s${i}`} aria-hidden className="text-muted-foreground/60">·</span>, p] : [p]))}
  </div>;
}
