/**
 * The Search tab's Subjects mode as plain data: the field's filter, the split
 * into this term and the earlier ones, and the grid's arrow keys. Pure; the
 * page is `app/src/pages/search/subjects/`.
 */
import type { Subject } from "@/lib/db";
import { displayCode, displayName } from "@/lib/format/format";

/** What the filter and "Did you mean" read for one subject. */
export function subjectText(s: Pick<Subject, "code" | "name">): string {
  return `${displayCode(s.code)} ${displayName(s.name, s.code)}`;
}

/** The subjects whose code or name holds every word typed, in any case. */
export function matchSubjects<T extends Pick<Subject, "code" | "name">>(subjects: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...subjects];
  return subjects.filter((s) => {
    const text = subjectText(s).toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export interface TermGroup {
  /** The term's name; "No term" when a subject has none. */
  name: string;
  subjects: Subject[];
}

export interface SubjectSplit {
  /** This term's subjects, by code. */
  thisTerm: Subject[];
  /** Earlier terms, newest first, each with its subjects by code. */
  earlier: TermGroup[];
  /** The name of this term when every current subject shares it, else "This term". */
  thisTermName: string;
}

const byCode = (a: Subject, b: Subject) => displayCode(a.code).localeCompare(displayCode(b.code));

/** `subjects` (already filtered) split into this term and the earlier ones. */
export function splitSubjects(subjects: readonly Subject[]): SubjectSplit {
  const thisTerm = subjects.filter((s) => s.is_current).sort(byCode);
  const names = new Set(thisTerm.map((s) => s.term_name ?? ""));
  const thisTermName = names.size === 1 && thisTerm[0].term_name ? thisTerm[0].term_name : "This term";
  const terms = new Map<string, { sort: string; subjects: Subject[] }>();
  for (const s of subjects) {
    if (s.is_current) continue;
    const name = s.term_name || "No term";
    const group = terms.get(name) ?? { sort: s.term_sort ?? "", subjects: [] };
    group.subjects.push(s);
    terms.set(name, group);
  }
  const earlier = [...terms.entries()]
    .sort(([an, a], [bn, b]) => (a.sort === b.sort ? an.localeCompare(bn) : a.sort < b.sort ? 1 : -1))
    .map(([name, g]) => ({ name, subjects: g.subjects.sort(byCode) }));
  return { thisTerm, earlier, thisTermName };
}

/** Whether "Earlier terms" opens by itself: something typed matches one of them. */
export function foldOpensFor(query: string, split: SubjectSplit): boolean {
  return query.trim() !== "" && split.earlier.length > 0;
}

/** "2 terms · 9 subjects", on the fold's button. */
export function earlierSummary(earlier: readonly TermGroup[]): string {
  const n = earlier.reduce((sum, t) => sum + t.subjects.length, 0);
  return `${earlier.length} ${earlier.length === 1 ? "term" : "terms"} · ${n} ${n === 1 ? "subject" : "subjects"}`;
}

export interface TileRect {
  top: number;
  left: number;
  width: number;
}

export type GridKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";

/**
 * Where an arrow key takes focus in the grids, from where the tiles are drawn
 * (`rects` in reading order, `from` the focused one or -1 for the field), so
 * a grid that follows the pane width and two grids one under the other both
 * work. ← → step through reading order, no wrap at the ends. ↑ ↓ go to the
 * nearest row above or below and, in it, the tile whose centre is closest;
 * ↑ from the first row returns to the field, ↓ from the last row stays.
 */
export function gridMove(rects: readonly TileRect[], from: number, key: GridKey): number | "field" | null {
  if (rects.length === 0) return null;
  if (from < 0) return key === "ArrowDown" ? 0 : null;
  if (key === "ArrowRight") return from + 1 < rects.length ? from + 1 : null;
  if (key === "ArrowLeft") return from > 0 ? from - 1 : null;
  const here = rects[from];
  const down = key === "ArrowDown";
  // Tiles of one row share a top to within a pixel.
  const rowTops = rects.map((r) => r.top).filter((t) => (down ? t > here.top + 1 : t < here.top - 1));
  if (rowTops.length === 0) return down ? null : "field";
  const target = down ? Math.min(...rowTops) : Math.max(...rowTops);
  const centre = here.left + here.width / 2;
  let best = -1;
  let gap = Infinity;
  rects.forEach((r, i) => {
    if (Math.abs(r.top - target) > 1) return;
    const d = Math.abs(r.left + r.width / 2 - centre);
    if (d < gap) {
      gap = d;
      best = i;
    }
  });
  return best;
}
