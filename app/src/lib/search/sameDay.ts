/**
 * Rows that name a lecture by its date alone are told apart by their start
 * time when two share a day ("Thu 22 Oct, 14:05"). One rule for Recent and
 * for typed results (`app/src/pages/search/`).
 */
export interface DatedRow {
  /** The date as a row shows it. */
  detail?: string;
  /** The lecture's start, ISO. */
  at?: string;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function withSameDayTimes<T extends DatedRow>(rows: readonly T[]): T[] {
  const days = new Map<string, number>();
  for (const r of rows) if (r.detail) days.set(r.detail, (days.get(r.detail) ?? 0) + 1);
  return rows.map((r) =>
    r.detail && r.at && (days.get(r.detail) ?? 0) > 1 ? { ...r, detail: `${r.detail}, ${time(r.at)}` } : r,
  );
}
