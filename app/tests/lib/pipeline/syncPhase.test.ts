import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SYNC_PHASE, syncPhaseWord } from "@/lib/pipeline/syncPhase";

const sync = join(import.meta.dir, "../../../src-tauri/src/sync");
const sources = [
  join(sync, "engine.rs"),
  join(sync, "tally.rs"),
  join(sync, "scrape/mod.rs"),
  ...readdirSync(join(sync, "phases"))
    .filter((name) => name.endsWith(".rs") && !name.endsWith("_tests.rs"))
    .map((name) => join(sync, "phases", name)),
];

/** Every phase key the engine sends: `phase("x")`, `phase: "x".into()` and
 *  the lecture refresh's `"phase":"x"`. */
function emitted(): Set<string> {
  const keys = new Set<string>();
  for (const file of sources) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/\bphase\("([a-z_]+)"\)|phase: "([a-z_]+)"\.into\(\)|"phase":\s*"([a-z_]+)"/g)) {
      keys.add(m[1] ?? m[2] ?? m[3]);
    }
  }
  return keys;
}

describe("the sync phase words", () => {
  test("cover every phase the engine emits, in one word, sentence case", () => {
    const keys = emitted();
    for (const key of ["home", "modules", "ed", "ed_lessons", "complete", "lectures"]) expect(keys).toContain(key);
    for (const key of keys) {
      if (key === "complete") {
        expect(syncPhaseWord(key)).toBeNull();
        continue;
      }
      expect(SYNC_PHASE[key], key).toBeDefined();
      expect(SYNC_PHASE[key]).toMatch(/^[A-Z][a-z]+$/);
    }
  });

  test("never show a raw key", () => {
    expect(syncPhaseWord("crawl_links")).toBeNull();
    expect(syncPhaseWord(null)).toBeNull();
    expect(syncPhaseWord("ed")).toBe("Discussion");
  });
});
