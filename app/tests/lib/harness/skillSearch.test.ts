import { describe, expect, test } from "bun:test";
import { installCount, searchQuery } from "@/lib/harness/skillSearch";

describe("a link or a search", () => {
  test("plain words search, whitespace collapsed", () => {
    expect(searchQuery("pptx")).toBe("pptx");
    expect(searchQuery("  power   point ")).toBe("power point");
    expect(searchQuery("frontend-design")).toBe("frontend-design");
  });

  test("anything that reads as a link sends nothing", () => {
    for (const text of [
      "anthropics/skills",
      "anthropics/skills@v1",
      "https://github.com/anthropics/skills",
      "github.com/anthropics/skills",
      "skills.sh",
      "https://skills.sh/anthropics/skills/pptx",
      "npx skills add anthropics/skills --skill pptx",
      "bunx skills add a",
      "pnpm dlx skills add a",
      "file:thing",
    ]) {
      expect(searchQuery(text)).toBeNull();
    }
  });

  test("one character is too short", () => {
    expect(searchQuery("")).toBeNull();
    expect(searchQuery(" p ")).toBeNull();
    expect(searchQuery("pd")).toBe("pd");
  });
});

describe("install counts", () => {
  test("whole below a thousand, then K and M with one decimal", () => {
    expect(installCount(1)).toBe("1 install");
    expect(installCount(812)).toBe("812 installs");
    expect(installCount(1000)).toBe("1K installs");
    expect(installCount(12_400)).toBe("12.4K installs");
    expect(installCount(123_456)).toBe("123K installs");
    expect(installCount(1_250_000)).toBe("1.3M installs");
  });
});
