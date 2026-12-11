/**
 * The rules behind a type page's filters and rows, as plain functions: a
 * due date's bucket, an assignment's status and chip, the order of a list and
 * the narrowing by words and choices (`app/src/pages/search/types/`).
 */
import { dueLabel } from "@/lib/format/dueLabel";
import { displayCode } from "@/lib/format/format";
import { matchesAll } from "./filters";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type DueBucket = "overdue" | "week" | "later" | "none";

export const DUE_BUCKETS: { value: DueBucket; label: string }[] = [
  { value: "overdue", label: "Overdue" },
  { value: "week", label: "Next 7 days" },
  { value: "later", label: "Later" },
  { value: "none", label: "No date" },
];

export function dueBucket(due: Date | null, now: number): DueBucket {
  if (!due) return "none";
  if (due.getTime() < now) return "overdue";
  return due.getTime() - now < WEEK_MS ? "week" : "later";
}

/** The header fields an assignment or a quiz carries (`TaskDoc`). */
export interface DatedDoc {
  due: Date | null;
  lock: Date | null;
  submitted: boolean;
}

export type DocStatus = "todo" | "submitted" | "closed";

export const DOC_STATUSES: { value: DocStatus; label: string }[] = [
  { value: "todo", label: "To do" },
  { value: "submitted", label: "Submitted" },
  { value: "closed", label: "Closed" },
];

/** Handed in beats closed (Canvas stopped taking it) beats still to do. */
export function docStatus(d: DatedDoc, now: number): DocStatus {
  if (d.submitted) return "submitted";
  if (d.lock && d.lock.getTime() < now) return "closed";
  return "todo";
}

export type ChipTone = "ok" | "warn" | "bad" | "plain";

/** The word on a row's chip, said in words as well as colour. */
export function docChip(d: DatedDoc, now: number): { text: string; tone: ChipTone } {
  const status = docStatus(d, now);
  if (status === "submitted") return { text: "Submitted", tone: "ok" };
  if (status === "closed") return { text: "Closed", tone: "plain" };
  const bucket = dueBucket(d.due, now);
  if (bucket === "overdue") return { text: "Overdue", tone: "bad" };
  if (bucket === "week") return { text: "Due soon", tone: "warn" };
  return { text: "To do", tone: "plain" };
}

/** Soonest due first, undated last; a date already past follows the coming
 *  ones, most recent first, so a term's old deadlines do not bury what is next. */
export function compareDue(a: Date | null, b: Date | null, now: number): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  const ta = a.getTime();
  const tb = b.getTime();
  const pa = ta < now;
  const pb = tb < now;
  if (pa !== pb) return pa ? 1 : -1;
  return pa ? tb - ta : ta - tb;
}

/** A due date's short label ("Tomorrow", "Sun 6 Dec") and how urgent it is. */
export function dueText(due: Date, now: number): { text: string; tone: ChipTone } {
  const { text, tone } = dueLabel(due.getTime(), new Date(now), { time: false });
  return { text, tone: tone === "overdue" ? "bad" : tone === "soon" ? "warn" : "plain" };
}

/** A task's or project's due text, from its stored `due_at`. */
export function parseDue(dueAt: string | null): Date | null {
  if (!dueAt) return null;
  const d = new Date(dueAt);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The choices a type page's pills make; an empty set narrows nothing. */
export interface TypeChoices {
  subjects: ReadonlySet<string>;
  due: ReadonlySet<string>;
  status: ReadonlySet<string>;
}

export const NO_CHOICES: TypeChoices = { subjects: new Set(), due: new Set(), status: new Set() };

export function hasChoices(c: TypeChoices): boolean {
  return c.subjects.size + c.due.size + c.status.size > 0;
}

export interface Narrowable {
  title: string;
  /** The subject's raw code, "" for none. */
  code: string;
  due: Date | null;
  status: string;
  /** More words the field matches, e.g. a task's project. */
  extra?: string;
}

/** Rows that pass every typed word and every pill with something chosen. */
export function narrow<T extends Narrowable>(rows: readonly T[], query: string, c: TypeChoices, now: number): T[] {
  return rows.filter(
    (r) =>
      (c.subjects.size === 0 || c.subjects.has(r.code)) &&
      (c.due.size === 0 || c.due.has(dueBucket(r.due, now))) &&
      (c.status.size === 0 || c.status.has(r.status)) &&
      matchesAll(`${r.title} ${r.extra ?? ""} ${r.code} ${displayCode(r.code)}`, query),
  );
}

/** How many rows each value of a field has, for the popovers' counts. */
export function countBy<T>(rows: readonly T[], by: (r: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(by(r), (counts.get(by(r)) ?? 0) + 1);
  return counts;
}
