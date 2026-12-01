import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// A file opens in the app — its page or its preview (`lib/files/preview.ts`)
// — never in another app: the only ways out are Show in Finder and, for a
// browser download the student asks to open, `open_download`. See
// docs/viewers.md, "Files without a page preview in the app".

const APP = join(import.meta.dir, "../..");

function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, ext, out);
    else if (ext.test(name)) out.push(path);
  }
  return out;
}

/** Rust that may hand a path to the system's default app. */
const RUST_ALLOWED = new Set(["src/shell/browser/downloads/commands.rs"]);

test("no Rust but a browser download's Open hands a file to another app", () => {
  const root = join(APP, "src-tauri");
  const offenders = files(join(root, "src"), /\.rs$/)
    .filter((f) => /\bopen_path\s*\(/.test(readFileSync(f, "utf8")))
    .map((f) => relative(root, f))
    .filter((f) => !RUST_ALLOWED.has(f));
  expect(offenders).toEqual([]);
});

test("the frontend never opens a file in another app", () => {
  const offenders = files(join(APP, "src"), /\.tsx?$/)
    .filter((f) => {
      const text = readFileSync(f, "utf8");
      return /import\s*\{[^}]*\bopenPath\b[^}]*\}\s*from\s*"@tauri-apps\/plugin-opener"/.test(text) || /open_course_file/.test(text);
    })
    .map((f) => relative(APP, f));
  expect(offenders).toEqual([]);
});
