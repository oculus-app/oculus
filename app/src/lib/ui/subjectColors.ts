import { displayCode } from "@/lib/format/format";
import { PERSONAL_COLOR, type IconPreference } from "@/lib/ui/iconPreferences";

/** A course keeps its appearance across terms sharing the display code. */
export const iconKey = (code: string) => displayCode(code);

/**
 * Automatic subject colours, ordered for wide hue spacing across a typical
 * four-subject term (indigo, green, orange, pink) before adding blue, gold
 * and violet for larger loads.
 */
export const AUTO_PALETTE = [
  "#8b93e8",
  "#7bbf8e",
  "#d79b6b",
  "#d78bb0",
  "#6ba5d7",
  "#c9b26b",
  "#a78bfa",
] as const;

export interface SubjectColorEntry {
  id?: number;
  code: string;
  term_sort?: string | null;
  term_name?: string | null;
  created_at?: string | null;
}

/** Deterministic fallback colour hashed from the display code. */
export function courseColor(code: string): string {
  const key = iconKey(code);
  let h = 0;
  for (let i = 0; i < key.length; i++) h = key.charCodeAt(i) + ((h << 5) - h);
  return AUTO_PALETTE[Math.abs(h) % AUTO_PALETTE.length];
}

function compareEntries(a: SubjectColorEntry, b: SubjectColorEntry): number {
  if (a.created_at && b.created_at && a.created_at !== b.created_at) {
    return a.created_at.localeCompare(b.created_at);
  }
  if (a.id != null && b.id != null && a.id !== b.id) {
    return a.id - b.id;
  }
  return 0;
}

function termBucket(entry: SubjectColorEntry): { kind: 0 | 1 | 2; value: string; key: string } {
  if (entry.term_sort) return { kind: 0, value: entry.term_sort, key: `s:${entry.term_sort}` };
  if (entry.term_name) return { kind: 1, value: entry.term_name, key: `n:${entry.term_name}` };
  return { kind: 2, value: "", key: "u:" };
}

/**
 * Assigns distinct automatic colours within each term for up to seven
 * subjects, falling back to `courseColor` beyond seven. Newer terms claim
 * first so the current term stays collision-free; within a term, earlier
 * `created_at` / lower `id` stays first so adding a subject never recolours
 * existing ones. A display code repeated across terms keeps one colour.
 */
export function assignAutoColors(
  subjects: readonly SubjectColorEntry[],
): Record<string, string> {
  const groups = new Map<
    string,
    { kind: 0 | 1 | 2; value: string; entries: SubjectColorEntry[] }
  >();
  for (const subject of subjects) {
    const bucket = termBucket(subject);
    let group = groups.get(bucket.key);
    if (!group) {
      group = { kind: bucket.kind, value: bucket.value, entries: [] };
      groups.set(bucket.key, group);
    }
    group.entries.push(subject);
  }

  const orderedTerms = [...groups.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind - b.kind;
    return b.value.localeCompare(a.value);
  });

  const assigned: Record<string, string> = {};
  for (const term of orderedTerms) {
    const sorted = [...term.entries].sort(compareEntries);
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const entry of sorted) {
      const key = iconKey(entry.code);
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }

    const used = new Set<string>();
    for (const key of keys) {
      if (assigned[key]) used.add(assigned[key]);
    }

    for (const key of keys) {
      if (assigned[key]) continue;
      const free = AUTO_PALETTE.find((c) => !used.has(c));
      const picked = free ?? courseColor(key);
      assigned[key] = picked;
      used.add(picked);
    }
  }

  return assigned;
}

/** Automatic colour for a subject code (ignoring student overrides). */
export function resolveAutoColor(
  code: string,
  autoColors?: Readonly<Record<string, string>>,
): string {
  const key = iconKey(code);
  return autoColors?.[key] ?? courseColor(key);
}

/**
 * The single resolver for a subject's colour: the student's pick if set,
 * otherwise its term-distinct automatic colour (or hash fallback). `null` /
 * `undefined` / empty (Personal) returns neutral grey.
 */
export function resolveSubjectColor(
  code: string | null | undefined,
  prefs?: Readonly<Record<string, IconPreference>>,
  autoColors?: Readonly<Record<string, string>>,
): string {
  if (!code) return PERSONAL_COLOR;
  const key = iconKey(code);
  return prefs?.[key]?.color ?? autoColors?.[key] ?? courseColor(key);
}
