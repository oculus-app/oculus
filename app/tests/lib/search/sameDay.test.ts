import { describe, expect, test } from "bun:test";
import { withSameDayTimes } from "@/lib/search/sameDay";

describe("withSameDayTimes", () => {
  const at = (h: number) => new Date(2026, 9, 22, h, 5).toISOString();
  test("two lectures of one day get their start times; a lone one does not", () => {
    const rows = withSameDayTimes([
      { detail: "Thu 22 Oct", at: at(9) },
      { detail: "Thu 22 Oct", at: at(14) },
      { detail: "Fri 23 Oct", at: at(9) },
      { detail: "p.3" },
    ]);
    expect(rows[0].detail).toMatch(/^Thu 22 Oct, .*9:05/);
    expect(rows[1].detail).toMatch(/^Thu 22 Oct, .*(2:05|14:05)/);
    expect(rows[2].detail).toBe("Fri 23 Oct");
    expect(rows[3].detail).toBe("p.3");
  });
});
