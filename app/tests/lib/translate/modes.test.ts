import { describe, expect, test } from "bun:test";
import { needsCall, type Entries } from "@/lib/translate/entries";
import { MODES, plainReading } from "@/lib/translate/modes";

describe("the window's readings", () => {
  test("are Full and Key terms, in that order", () => {
    expect(MODES).toEqual([
      { id: "full", label: "Full" },
      { id: "keyTerms", label: "Key terms" },
    ]);
  });

  test("Copy takes Full as is and Key terms without markers", () => {
    expect(plainReading("full", "Hàm [[recursion]]")).toBe("Hàm [[recursion]]");
    expect(plainReading("keyTerms", "Hàm [[recursion]]")).toBe("Hàm recursion");
  });

  test("each is asked once and kept while the other is shown", () => {
    let entries: Entries = {};
    expect(needsCall(entries, "full")).toBe(true);
    entries = { ...entries, full: { status: "done", text: "a" } };
    expect(needsCall(entries, "full")).toBe(false);
    expect(needsCall(entries, "keyTerms")).toBe(true);
    entries = { ...entries, keyTerms: { status: "done", text: "b" } };
    expect(needsCall(entries, "full")).toBe(false);
    expect(needsCall(entries, "keyTerms")).toBe(false);
  });

  test("a failed reading is asked again when chosen again", () => {
    expect(needsCall({ keyTerms: { status: "error", message: "x" } }, "keyTerms")).toBe(true);
  });
});
