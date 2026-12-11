import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Database as SQLite } from "bun:sqlite";
import type Database from "@tauri-apps/plugin-sql";
import * as connection from "@/lib/db/connection";
import { SHOW_ME_KEY, sentShowMe, showMeFrom, useShowMe } from "@/stores/chat/showMeStore";
import { withShowMe } from "@/lib/harness/commands";

// The switch over a real `settings` table: what it saves, and what a send carries.
const sqlite = new SQLite(":memory:");
sqlite.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
const saved = () => (sqlite.query("SELECT value FROM settings WHERE key = ?").get(SHOW_ME_KEY) as { value: string } | null)?.value;
let restore: () => void;

beforeAll(() => {
  const db = spyOn(connection, "getDb").mockResolvedValue({
    execute: async (sql: string, bindings: unknown[] = []) => {
      const r = sqlite.query(sql).run(...(bindings as (string | number | null)[]));
      return { rowsAffected: r.changes, lastInsertId: Number(r.lastInsertRowid) };
    },
    select: async (sql: string, bindings: unknown[] = []) => sqlite.query(sql).all(...(bindings as (string | number | null)[])),
  } as unknown as Database);
  restore = () => db.mockRestore();
});

afterAll(() => restore());

beforeEach(() => {
  sqlite.exec("DELETE FROM settings");
  useShowMe.setState({ on: false, loaded: false });
});

describe("Show me", () => {
  test("a new install is off", async () => {
    expect(showMeFrom(null)).toBe(false);
    await useShowMe.getState().load();
    expect(useShowMe.getState()).toMatchObject({ on: false, loaded: true });
  });

  test("only `on` is on", () => {
    expect(showMeFrom("on")).toBe(true);
    expect(showMeFrom("off")).toBe(false);
    expect(showMeFrom("yes")).toBe(false);
  });

  test("a flip is saved at once and read back on the next launch", async () => {
    await useShowMe.getState().set(true);
    expect(saved()).toBe("on");
    useShowMe.setState({ on: false, loaded: false });
    await useShowMe.getState().load();
    expect(useShowMe.getState().on).toBe(true);
    await useShowMe.getState().set(false);
    expect(saved()).toBe("off");
  });

  test("a flip while the saved value is being read wins", async () => {
    const reading = useShowMe.getState().load();
    await useShowMe.getState().set(true);
    await reading;
    expect(useShowMe.getState().on).toBe(true);
  });

  test("a send carries the switch once it is known; before that Rust reads it", async () => {
    expect(sentShowMe()).toBeUndefined();
    expect(withShowMe({ model: "m" })).toEqual({ model: "m" });
    await useShowMe.getState().set(true);
    expect(withShowMe({ model: "m" })).toEqual({ model: "m", showMe: true });
  });

  test("a send that names its own value keeps it", async () => {
    await useShowMe.getState().set(true);
    expect(withShowMe({ showMe: false })).toEqual({ showMe: false });
  });
});
