import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { extensionsWhere, KIND_IDS } from "@/lib/files/kinds";

// A file kind is declared once, in `app/src/lib/files/kinds/` (docs/viewers.md,
// "Every file opens in the app"): adding a format is one entry there. Anywhere
// else in `app/src`, a list of extensions — an array of them, a regex
// alternation such as `/\.(png|jpe?g)$/`, a switch over them — is a second copy
// that the next format would miss. Code asks `fileKindOf` instead.

const APP = join(import.meta.dir, "../..");
const OWNER = "src/lib/files/kinds/";

/** Lines that may still name extensions, each with why it is not a kind
 *  decision. */
const ALLOWED: [file: string, text: string, why: string][] = [
  ["src/components/code/languages/languages.ts", 'keywords: ["cpp", "cxx"]', "words the code-block language picker searches, not file kinds"],
  ["src/lib/harness/skillSearch.ts", "(com|sh|io|dev)", "web address endings, so a pasted link is not searched as a name"],
];

const EXTENSIONS = new Set(extensionsWhere(() => true));
/** Kind ids double as category names (`"whiteboard"`, `"pdf"`), so a switch
 *  label that is one says nothing about extensions. */
const KIND_WORDS = new Set<string>(KIND_IDS);

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

/** `\.(a|b…)` in a regex literal or source: an alternation of extensions. */
const ALTERNATION = /\\\.\((?:\?:)?[A-Za-z0-9?[\]]+(?:\|[A-Za-z0-9?[\]]+)+\)/;
const STRING = /["'`]([a-z0-9]+)["'`]/g;

/** What on `line` names two or more extensions, or null. `previous` is the
 *  line before, for a switch's labels split across lines. */
function listOn(line: string, previous: string): string | null {
  const code = line.replace(/\/\/.*$/, "");
  if (/^\s*(\*|\/\*)/.test(code)) return null;
  if (ALTERNATION.test(code)) return "a regex alternation of extensions";
  // An array of nothing but strings, every one an extension and two of them
  // longer than a letter (a `[key, value]` pair such as `["html", "h"]` is not a list).
  for (const array of code.matchAll(/\[((?:\s*["'`][a-z0-9]+["'`]\s*,?)+)\]/g)) {
    const named = [...array[1].matchAll(STRING)].map((m) => m[1]);
    if (named.every((e) => EXTENSIONS.has(e)) && named.filter((e) => e.length > 1).length >= 2)
      return `an array of extensions (${named.join(", ")})`;
  }
  // A line of a list written across lines: strings and commas alone.
  if (/^\s*(?:["'`][a-z0-9]+["'`]\s*,\s*)+(?:["'`][a-z0-9]+["'`])?\s*$/.test(code)) {
    const named = [...code.matchAll(STRING)].map((m) => m[1]);
    if (named.every((e) => EXTENSIONS.has(e)) && named.filter((e) => e.length > 1).length >= 2)
      return `a line of a list of extensions (${named.join(", ")})`;
  }
  const label = (l: string) => /^\s*case\s+["']([a-z0-9]+)["']\s*:/.exec(l)?.[1];
  const extension = (e: string | undefined) => e != null && EXTENSIONS.has(e) && !KIND_WORDS.has(e);
  if (extension(label(code)) && extension(label(previous))) return "a switch over extensions";
  return null;
}

test("only the table of kinds lists extensions", () => {
  const hits: string[] = [];
  for (const path of sources(join(APP, "src"))) {
    const rel = relative(APP, path).split(sep).join("/");
    if (rel.startsWith(OWNER)) continue;
    const lines = readFileSync(path, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (ALLOWED.some(([file, text]) => file === rel && line.includes(text))) return;
      const what = listOn(line, lines[i - 1] ?? "");
      if (what) hits.push(`${rel}:${i + 1} ${what}: ${line.trim()}`);
    });
  }
  expect(hits).toEqual([]);
});

test("every allowance still matches a line", () => {
  const stale = ALLOWED.filter(
    ([file, text]) => !readFileSync(join(APP, file), "utf8").split("\n").some((l) => l.includes(text)),
  ).map(([file, text]) => `${file}: ${text}`);
  expect(stale).toEqual([]);
});

test("the checks catch the shapes they name", () => {
  expect(listOn(`const IMAGE = /\\.(png|jpe?g|gif)$/i;`, "")).toBe("a regex alternation of extensions");
  expect(listOn(`const AUDIO = ["mp3", "wav", "m4a"];`, "")).toContain("an array of extensions");
  expect(listOn(`  "zip", "tar", "gz", "tgz",`, "")).toContain("a line of a list of extensions");
  expect(listOn(`    case "docx":`, `    case "doc":`)).toBe("a switch over extensions");
  expect(listOn(`page("parsing", ["pdf", "library"]),`, "")).toBeNull();
  expect(listOn(`    case "notebook": return Notebook;`, `    case "whiteboard": return Scribble;`)).toBeNull();
  expect(listOn(`return raw.replace(/\\.md$/i, "");`, "")).toBeNull();
});
