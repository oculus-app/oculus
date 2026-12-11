import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// On Windows, Oculus stores the library under `%USERPROFILE%\Oculus` rather
// than `%APPDATA%\com.tchan.oculus`. Frontend code must read the shared root
// through Rust's `get_data_dir` command (`useDataDir.ts`), never Tauri's
// `appDataDir()`.

const APP = join(import.meta.dir, "../..");
const RUST_LIB = join(APP, "src-tauri/src/lib.rs");
const USE_DATA_DIR = join(APP, "src/hooks/backend/useDataDir.ts");

function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, ext, out);
    else if (ext.test(name)) out.push(path);
  }
  return out;
}

test("frontend code never imports or calls appDataDir and resolves dataDir via get_data_dir", () => {
  const offenders = files(join(APP, "src"), /\.tsx?$/)
    .filter((f) => /\bappDataDir\b/.test(readFileSync(f, "utf8")))
    .map((f) => relative(APP, f));
  expect(offenders).toEqual([]);

  const rustLib = readFileSync(RUST_LIB, "utf8");
  expect(rustLib).toContain("pub fn get_data_dir() -> String");
  expect(rustLib).toMatch(/generate_handler!\[[\s\S]*\bget_data_dir,/);

  const hook = readFileSync(USE_DATA_DIR, "utf8");
  expect(hook).toContain('invoke<string>("get_data_dir")');
});
