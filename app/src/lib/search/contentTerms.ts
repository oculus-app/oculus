/**
 * Course content's rows under their terms: this term first, then the term
 * before it, the rest folded as "Earlier terms". Pure; the order inside a
 * term is the group's own relevance order, which a split never changes.
 */
import type { Subject } from "@/lib/db";

/** Terms shown open; every older one folds. */
export const OPEN_TERMS = 2;

export interface TermInfo {
  /** The term's name; "" when the subject has none or is not known. */
  key: string;
  name: string;
  /** `YYYY-MM`, "" when unknown, so an unknown term sorts last. */
  sort: string;
  /** "this term", "last term" or null. */
  tag: "this term" | "last term" | null;
}

export interface TermBlock<T> {
  term: TermInfo;
  rows: T[];
}

export interface TermSplit<T> {
  open: TermBlock<T>[];
  earlier: TermBlock<T>[];
}

/** The tag each term name carries: the current term, and the newest term
 *  that is not current, from every subject in the library (not only the hits). */
function tagsOf(subjects: readonly Subject[]): Map<string, TermInfo["tag"]> {
  const tags = new Map<string, TermInfo["tag"]>();
  let last: Subject | undefined;
  for (const s of subjects) {
    if (!s.term_name) continue;
    if (s.is_current) tags.set(s.term_name, "this term");
    else if (s.term_sort && (!last || s.term_sort > (last.term_sort ?? ""))) last = s;
  }
  if (last?.term_name && !tags.has(last.term_name)) tags.set(last.term_name, "last term");
  return tags;
}

/** The term of each subject code, keyed by code. */
export function termsByCode(subjects: readonly Subject[]): Map<string, TermInfo> {
  const tags = tagsOf(subjects);
  return new Map(
    subjects.map((s) => {
      const name = s.term_name ?? "";
      return [s.code, { key: name, name: name || "No term", sort: s.term_sort ?? "", tag: name ? (tags.get(name) ?? null) : null }];
    }),
  );
}

const UNKNOWN: TermInfo = { key: "", name: "No term", sort: "", tag: null };

/** Several subjects of one term share its name; two terms never share one. */
function compare(a: TermInfo, b: TermInfo): number {
  if (a.sort !== b.sort) return a.sort < b.sort ? 1 : -1;
  return a.name.localeCompare(b.name);
}

/** `rows` split by term (newest first), the first `OPEN_TERMS` open. A row
 *  whose subject is unknown goes under "No term", last. */
export function splitByTerm<T>(rows: readonly T[], codeOf: (row: T) => string | null, terms: ReadonlyMap<string, TermInfo>): TermSplit<T> {
  const blocks = new Map<string, TermBlock<T>>();
  for (const row of rows) {
    const code = codeOf(row);
    const term = (code && terms.get(code)) || UNKNOWN;
    const block = blocks.get(term.key);
    if (block) block.rows.push(row);
    else blocks.set(term.key, { term, rows: [row] });
  }
  const sorted = [...blocks.values()].sort((a, b) => compare(a.term, b.term));
  return { open: sorted.slice(0, OPEN_TERMS), earlier: sorted.slice(OPEN_TERMS) };
}

/** How many different terms `codes` span. */
export function termCount(codes: readonly (string | null)[], terms: ReadonlyMap<string, TermInfo>): number {
  return new Set(codes.map((c) => (c && terms.get(c)?.key) || "")).size;
}
