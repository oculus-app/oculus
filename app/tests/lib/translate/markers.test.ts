import { describe, expect, test } from "bun:test";
import { markKeyTerms, plainKeyTerms } from "@/lib/translate/markers";

describe("kept key terms", () => {
  const reply = "Đây là [[recursion]] với [[base case]] là n = 0.";

  test("show as inline code", () => {
    expect(markKeyTerms(reply)).toBe("Đây là `recursion` với `base case` là n = 0.");
  });

  test("copy as plain words", () => {
    expect(plainKeyTerms(reply)).toBe("Đây là recursion với base case là n = 0.");
  });

  test("brackets that are not a term stay", () => {
    for (const odd of ["a[[b", "x [[ ]] y", "[[a\nb]]", "[[`c`]]"]) {
      expect(markKeyTerms(odd)).toBe(odd);
    }
  });
});
