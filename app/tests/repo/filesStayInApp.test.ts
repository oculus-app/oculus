import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// A file opens in the app — its page or its preview (`lib/files/preview.ts`)
// — and leaves it only when asked: Show in Finder, the no-viewer page's Open
// button (`open_outside`, named in that one module) and, for a browser
// download saved outside the library, `browser_download_open`. See
// docs/viewers.md, "Every file opens in the app".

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
const RUST_ALLOWED = new Set(["src/shell/browser/downloads/commands.rs", "src/library/open_outside/mod.rs"]);

test("no Rust but a browser download's Open and `open_outside` hands a file to another app", () => {
  const root = join(APP, "src-tauri");
  const offenders = files(join(root, "src"), /\.rs$/)
    .filter((f) => /\bopen_path\s*\(/.test(readFileSync(f, "utf8")))
    .map((f) => relative(root, f))
    .filter((f) => !RUST_ALLOWED.has(f));
  expect(offenders).toEqual([]);
});

/** The no-viewer page's button: the one frontend file that names `open_outside`. */
const OPEN_OUTSIDE_CALLER = "src/components/files/preview/OpenOutside.tsx";

const frontend = () => files(join(APP, "src"), /\.tsx?$/).map((f) => ({ path: relative(APP, f), text: readFileSync(f, "utf8") }));

test("the frontend never opens a file in another app by itself", () => {
  const offenders = frontend()
    .filter(({ text }) =>
      /import\s*\{[^}]*\bopenPath\b[^}]*\}\s*from\s*"@tauri-apps\/plugin-opener"/.test(text) || /open_course_file/.test(text))
    .map(({ path }) => path);
  expect(offenders).toEqual([]);
});

test("only the no-viewer page's button reaches `open_outside`", () => {
  const callers = frontend()
    .filter(({ text }) => /\bopen_outside\b/.test(text))
    .map(({ path }) => path);
  expect(callers).toEqual([OPEN_OUTSIDE_CALLER]);
});
