import { describe, expect, test } from "bun:test";
import { plainMath, plainMathIn } from "@/lib/harness/plainMath";
import { flattenPreview } from "@/lib/harness/reads";

describe("plainMath", () => {
  test("common commands become their symbols", () => {
    expect(plainMath("\\beta^2-4mk")).toBe("β²-4mk");
    expect(plainMath("\\displaystyle\\lim_{n\\to\\infty}\\frac{1}{n}")).toBe("lim_n→∞(1)/(n)");
    expect(plainMath("\\sqrt{x^{2}+1}")).toBe("√(x²+1)");
  });

  test("an unknown command loses its backslash, and no source shows", () => {
    expect(plainMath("\\operatorname{rank}(A)")).toBe("operatornamerank(A)");
    expect(plainMath("x^{a+b}")).toBe("x^(a+b)");
  });

  test("only maths spans change, and prices stay", () => {
    expect(plainMathIn("Compute $\\beta^2-4mk$ for it")).toBe("Compute β²-4mk for it");
    expect(plainMathIn("It costs $5 and $10 today")).toBe("It costs $5 and $10 today");
    expect(plainMathIn("\\(x\\le y\\) and $$a\\ne b$$")).toBe("x≤y and a≠b");
  });

  test("a preview reads maths as text", () => {
    expect(flattenPreview("Find $\\displaystyle\\lim_{x\\to 0}\\frac{\\sin x}{x}$.")).toBe("Find lim_x→0(sin x)/(x).");
  });
});
