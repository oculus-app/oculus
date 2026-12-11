import { getDb } from "@/lib/db";
import { addDays, dayKey } from "./days";

/** Active seconds in each local hour of one day, midnight first. */
export type DayHours = number[];

/** Days of history Home's headline learns the student's hours from. */
export const HABIT_DAYS = 28;

/** Active seconds per hour for the last `HABIT_DAYS` and today, by day key;
 *  empty on a database that predates the table. `usage_hours.hour` is the
 *  local `YYYY-MM-DD HH`. */
export async function loadUsageHours(today: Date): Promise<Map<string, DayHours>> {
  const db = await getDb();
  let rows: { hour: string; active: number }[];
  try {
    rows = await db.select(
      `SELECT hour, active_seconds AS active FROM usage_hours WHERE hour >= $1`,
      [dayKey(addDays(today, -HABIT_DAYS))],
    );
  } catch (e) {
    if (String(e).includes("no such table")) return new Map();
    throw e;
  }
  return hoursByDay(rows);
}

/** Rows of `YYYY-MM-DD HH` and active seconds, as 24 hours per day. */
export function hoursByDay(rows: readonly { hour: string; active: number }[]): Map<string, DayHours> {
  const out = new Map<string, DayHours>();
  for (const { hour, active } of rows) {
    const match = /^(\d{4}-\d{2}-\d{2}) (\d{2})/.exec(hour);
    if (!match) continue;
    const [, day, hh] = match;
    const h = Number(hh);
    if (h > 23) continue;
    let hours = out.get(day);
    if (!hours) out.set(day, (hours = new Array<number>(24).fill(0)));
    hours[h] += active ?? 0;
  }
  return out;
}
