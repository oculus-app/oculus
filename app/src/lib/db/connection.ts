import { invoke } from "@tauri-apps/api/core";
import Database from "@tauri-apps/plugin-sql";
import { DB_PATH } from "@/lib/files/statePaths";

let _db: Promise<Database> | null = null;

/** `DB_URL` in `app/src-tauri/src/library/paths/db.rs`: the Unix database URL
 *  and fallback when `get_db_url` is unavailable. `tauri-plugin-sql` keys
 *  migrations by the exact URL string, so `getDb()` asks Rust for
 *  `get_db_url` (`app/tests/repo/dbUrl.test.ts`). */
export const DB_URL = `sqlite:${DB_PATH}`;

async function openDb(): Promise<Database> {
  const resolved = await invoke<string>("get_db_url").catch(() => null);
  const url = typeof resolved === "string" && resolved.length > 0 ? resolved : DB_URL;
  return Database.load(url);
}

export function getDb(): Promise<Database> {
  // Share initialization across the shell, restored panes and StrictMode mounts.
  // A failed load leaves the next call free to retry, except a failed
  // migration: the plugin hands over its migrations to the first load only,
  // so a retry would open the database without them and hide the error.
  return (_db ??= openDb().catch((error) => {
    if (!/migration/i.test(String(error))) _db = null;
    throw error;
  }));
}
