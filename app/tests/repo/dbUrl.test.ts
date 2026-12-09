import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DB_URL } from "@/lib/db/connection";

// `tauri-plugin-sql` keys the migrations Rust registers by the database's
// URL, and hands them to the first `Database.load` of that same string. A
// frontend that spells it differently opens a second, empty database.

const RUST_DB = join(import.meta.dir, "../../src-tauri/src/library/paths/db.rs");
const RUST_LIB = join(import.meta.dir, "../../src-tauri/src/lib.rs");
const FRONTEND_CONNECTION = join(import.meta.dir, "../../src/lib/db/connection.ts");

test("the frontend loads the database Rust registers migrations for", () => {
  const rustDb = readFileSync(RUST_DB, "utf8");
  const rust = /^pub const DB_URL: &str = "([^"]+)";$/m.exec(rustDb)?.[1];
  expect(rust).toBeDefined();
  expect(DB_URL).toBe(rust!);

  const rustLib = readFileSync(RUST_LIB, "utf8");
  expect(rustLib).toContain("library::paths::db_url(&library::paths::data_dir())");
  expect(rustLib).toContain("pub fn get_db_url() -> String");
  expect(rustLib).toMatch(/generate_handler!\[[\s\S]*\bget_db_url,/);

  const connection = readFileSync(FRONTEND_CONNECTION, "utf8");
  expect(connection).toContain('invoke<string>("get_db_url")');
});
