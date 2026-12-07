import { useMemo, useState } from "react";
import type { ReactNode } from "react";

/** One choice in a {@link PropertyMenu}. */
export type PickerItem = {
  id: string;
  label: string;
  /** A glyph, project icon or tag dot before the label. */
  icon?: ReactNode;
  /** Muted text at the right: a date, a count. */
  hint?: string;
  /** More terms the query matches, as a subject's name for its code. */
  keywords?: string[];
  /** A muted heading drawn where the section changes. */
  section?: string;
  tone?: "default" | "danger";
  /** Why it can't be picked, shown under the label; the row is skipped. */
  disabled?: string;
  /** Listed only when a query matches it, never in the unqueried list (Filter's
   *  values, typed straight into its list of fields). */
  searchOnly?: boolean;
};

/** Where a query matched a label, for bolding. */
export type Match = { start: number; end: number };

export type PickerRow =
  | { kind: "heading"; section: string; first: boolean }
  | { kind: "fold"; section: string; count: number; open: boolean; first: boolean }
  | { kind: "item"; item: PickerItem; match: Match | null; number?: number; parsed: boolean }
  | { kind: "create"; name: string };

/** Lower case, one space between words, no ends: how queries and labels compare. */
export const normalise = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

const wordChar = /[\p{L}\p{N}]/u;
const startsWord = (text: string, at: number) => at === 0 || !wordChar.test(text[at - 1]);

/** The first place `query` starts a word of `text`, else -1. */
function wordPrefix(text: string, query: string): number {
  for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + 1)) {
    if (startsWord(text, at)) return at;
  }
  return -1;
}

/**
 * How well `query` (normalised) matches an item, lower first, or null for no
 * match: the label's start, a word of the label, a keyword's word, anywhere
 * in the label, anywhere in a keyword.
 */
export function rankItem(item: PickerItem, query: string): { tier: number; match: Match | null } | null {
  const label = item.label.toLowerCase();
  const at = wordPrefix(label, query);
  const hit = (start: number) => ({ start, end: start + query.length });
  if (at === 0) return { tier: 0, match: hit(0) };
  if (at > 0) return { tier: 1, match: hit(at) };
  const keys = (item.keywords ?? []).map((k) => k.toLowerCase());
  if (keys.some((k) => wordPrefix(k, query) >= 0)) return { tier: 2, match: null };
  const inside = label.indexOf(query);
  if (inside >= 0) return { tier: 3, match: hit(inside) };
  if (keys.some((k) => k.includes(query))) return { tier: 4, match: null };
  return null;
}

export type RowsInput = {
  items: PickerItem[];
  query: string;
  /** Typed values (dates), listed first whatever the query. */
  parse?: (query: string) => PickerItem[];
  /** A query that names no item exactly offers `Create "query"`. */
  creatable?: boolean;
  /** 1–9 on the first nine items while the query is empty. */
  numbered?: boolean;
  /** `false` lists every item whatever the query, which then only feeds `parse`. */
  filter?: boolean;
  /** Sections drawn behind a fold while the query is empty. */
  foldable?: string[];
  /** The foldable sections opened by hand. */
  unfolded?: ReadonlySet<string>;
};

/**
 * What the list shows. With a query (and `filter`), matches are ranked flat
 * with no headings; otherwise items keep the caller's order and sections.
 * Parsed rows lead either way; the create row ends the list.
 */
export function pickerRows({
  items,
  query,
  parse,
  creatable = false,
  numbered = false,
  filter = true,
  foldable = [],
  unfolded = new Set(),
}: RowsInput): PickerRow[] {
  const q = normalise(query);
  const rows: PickerRow[] = (q && parse ? parse(query.trim()) : []).map((item) => ({
    kind: "item",
    item,
    match: null,
    parsed: true,
  }));

  if (q && filter) {
    const ranked = items
      .map((item, order) => ({ item, order, rank: rankItem(item, q) }))
      .filter((r) => r.rank)
      .sort((a, b) => a.rank!.tier - b.rank!.tier || a.order - b.order);
    for (const r of ranked) rows.push({ kind: "item", item: r.item, match: r.rank!.match, parsed: false });
  } else {
    let section: string | undefined;
    let hidden = false;
    let number = 0;
    for (const item of items) {
      if (item.searchOnly) continue;
      if (item.section !== section) {
        section = item.section;
        hidden = false;
        if (section !== undefined) {
          const first = rows.length === 0;
          if (!q && foldable.includes(section)) {
            const count = items.filter((i) => i.section === section && !i.searchOnly).length;
            hidden = !unfolded.has(section);
            rows.push({ kind: "fold", section, count, open: !hidden, first });
          } else {
            rows.push({ kind: "heading", section, first });
          }
        }
      }
      if (hidden) continue;
      const shown = numbered && !q && number < 9 ? ++number : undefined;
      rows.push({ kind: "item", item, match: null, number: shown, parsed: false });
    }
  }

  if (creatable && q && !items.some((i) => normalise(i.label) === q)) {
    rows.push({ kind: "create", name: query.trim().replace(/\s+/g, " ") });
  }
  return rows;
}

/** Rows the keys and the pointer can land on. */
export const landable = (row: PickerRow | undefined) =>
  !!row && (row.kind === "create" || row.kind === "fold" || (row.kind === "item" && !row.item.disabled));

/** The next landable row from `from` by `step`, wrapping; -1 when there is none. */
export function stepActive(rows: PickerRow[], from: number, step: 1 | -1): number {
  const n = rows.length;
  // From no row, up lands on the last one.
  const start = from < 0 && step < 0 ? n : from;
  for (let i = 1; i <= n; i++) {
    const at = (((start + step * i) % n) + n) % n;
    if (landable(rows[at])) return at;
  }
  return -1;
}

/** The first landable row, or the row holding `id` when it is one. */
export function initialActive(rows: PickerRow[], id?: string | null): number {
  if (id != null) {
    const at = rows.findIndex((r) => r.kind === "item" && !r.parsed && r.item.id === id);
    if (landable(rows[at])) return at;
  }
  return stepActive(rows, -1, 1);
}

export type KeyInput = {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
};

export type KeyAction =
  | { type: "move"; to: number }
  | { type: "pick"; row: number }
  | { type: "clear" }
  | { type: "close" }
  | { type: "remove-last" }
  | { type: "stop" }
  | null;

/**
 * What a key in the search field does. `null` leaves it to the field (typing).
 * Esc clears a query first and closes after; Tab moves like the arrows so
 * focus never leaves the list; Backspace on an empty multi query drops the
 * last value; 1–9 pick a numbered row only while the query is empty.
 */
export function pickerKey(
  e: KeyInput,
  s: { query: string; rows: PickerRow[]; active: number; multi: boolean; hasValue: boolean },
): KeyAction {
  if (e.isComposing) return null;
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  const down = (e.key === "ArrowDown" && plain) || (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "n") || (e.key === "Tab" && !e.shiftKey);
  const up = (e.key === "ArrowUp" && plain) || (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "p") || (e.key === "Tab" && e.shiftKey);
  if (down || up) {
    const to = stepActive(s.rows, s.active, down ? 1 : -1);
    return to < 0 ? { type: "stop" } : { type: "move", to };
  }
  if (e.key === "Enter" && plain) return landable(s.rows[s.active]) ? { type: "pick", row: s.active } : { type: "stop" };
  if (e.key === "Escape") return s.query ? { type: "clear" } : { type: "close" };
  if (e.key === "Backspace" && plain && !s.query && s.multi) return s.hasValue ? { type: "remove-last" } : null;
  if (/^[1-9]$/.test(e.key) && plain && !e.shiftKey && !s.query.trim()) {
    const row = s.rows.findIndex((r) => r.kind === "item" && r.number === Number(e.key));
    if (row < 0) return null;
    return landable(s.rows[row]) ? { type: "pick", row } : { type: "stop" };
  }
  return null;
}

/**
 * With `filter={false}` the query only feeds `parse`, so a query that parses
 * to nothing landable leaves no row active (-1): Enter then picks nothing
 * rather than an unrelated item. The arrows still move into the list.
 */
export function queryActive(rows: PickerRow[], query: string, filter = true): number | null {
  if (filter || !normalise(query)) return null;
  return rows.some((r) => r.kind === "item" && r.parsed && landable(r)) ? null : -1;
}

/**
 * A picker's list state: the query, the rows it shows and the active row.
 * Mounted with the popover's body, so each opening starts empty on the
 * current value.
 */
export function usePickerList(input: Omit<RowsInput, "query" | "unfolded"> & { value?: string | string[] | null }) {
  const { items, parse, creatable, numbered, filter, foldable, value } = input;
  const values = value == null ? [] : Array.isArray(value) ? value : [value];
  // A single picker opens on its value; a multi picker on its first row.
  const current = Array.isArray(value) ? null : value;
  const [query, setQueryState] = useState("");
  // A folded section holding a current value starts open.
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(
    () => new Set(items.filter((i) => i.section && values.includes(i.id)).map((i) => i.section!)),
  );
  const rows = useMemo(
    () => pickerRows({ items, query, parse, creatable, numbered, filter, foldable, unfolded }),
    [items, query, parse, creatable, numbered, filter, foldable, unfolded],
  );
  const [active, setActiveState] = useState(() => initialActive(rows, current));
  // A row that stopped being landable (the list changed under it) hands over to the first one.
  const clamped = active < 0 || landable(rows[active]) ? active : initialActive(rows);

  const setQuery = (next: string) => {
    setQueryState(next);
    const nextRows = pickerRows({ items, query: next, parse, creatable, numbered, filter, foldable, unfolded });
    setActiveState(queryActive(nextRows, next, filter) ?? initialActive(nextRows, normalise(next) ? null : current));
  };
  const toggleFold = (section: string) =>
    setUnfolded((was) => {
      const next = new Set(was);
      if (!next.delete(section)) next.add(section);
      return next;
    });

  return { query, setQuery, rows, active: clamped, setActive: setActiveState, toggleFold };
}
