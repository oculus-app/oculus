import { describe, expect, test } from "bun:test";
import { minSize } from "@/hooks/lectures/useTranscriptDock";

describe("dock floor", () => {
  test("a marked passage raises the bottom dock's floor on the Transcript tab only", () => {
    expect(minSize("transcript", true, true)).toBeGreaterThan(minSize("transcript", true));
    expect(minSize("chapters", true, true)).toBe(minSize("chapters", true));
    expect(minSize("chat", true, true)).toBe(minSize("chat", true));
  });
  test("a side dock keeps its width floor", () => {
    expect(minSize("transcript", false, true)).toBe(minSize("transcript", false));
  });
});
