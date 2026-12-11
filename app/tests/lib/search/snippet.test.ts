import { describe, expect, test } from "bun:test";
import { cleanText, makeSnippet } from "@/lib/search/snippet";

/** Page 171 of the MAST10006 lecture slides, as parsing wrote it. */
const PAGE_171 = String.raw`## Partial Fractions

Let $f ( x )$ and $g ( x )$ be polynomials, then

$$
\begin{array} { r l } { f ( x ) } & { { } \longrightarrow { \mathsf { d e g r e e } } n } \\ { g ( x ) } & { { } \longrightarrow { \mathsf { d e g r e e } } d } \end{array}
$$

can be written as the sum of partial fractions.

Case 1: $n < d$

1. Factorise $g$ over the real numbers.

2. Write down partial fraction expansion.

3. Find unknown coefficients

$$
A , A _ { 1 } , A _ { 2 } , \ldots , A _ { r } , B , B _ { 1 } , B _ { 2 } , \ldots , B _ { r } .
$$

170 / 384`;

const marked = (s: { text: string; ranges: { start: number; end: number }[] }) =>
  s.ranges.map((r) => s.text.slice(r.start, r.end));

describe("cleanText", () => {
  test("a Markdown escape is the character it protects", () => {
    expect(cleanText(String.raw`MAST10006\_2026\_SM2 costs 5 \* 3 \# done`)).toBe("MAST10006_2026_SM2 costs 5 * 3 # done");
    expect(cleanText("`a\\_b` stays")).toBe("a\\_b stays");
  });

  test("renders a page's maths as words and drops the markup", () => {
    const text = cleanText(PAGE_171);
    expect(text.startsWith("Partial Fractions Let f(x) and g(x) be polynomials, then f(x) → degree n; g(x) → degree d can be written")).toBe(true);
    expect(text).toContain("Case 1: n < d 1. Factorise g over the real numbers.");
    expect(text).toContain("A, A_1, A_2");
    expect(text).not.toMatch(/[$\\]|begin|array|##/);
  });

  test("renders fractions, scripts, symbols and tags", () => {
    expect(cleanText(String.raw`$$ \int { \frac { x ^ { 4 } + 2 x + 1 } { ( x - 1 ) ( x ^ { 2 } + 1 ) } } { \mathrm { d } } x .\tag{b} $$`))
      .toBe("∫ (x^4 + 2 x + 1)/((x - 1) (x^2 + 1)) d x. (b)");
    expect(cleanText(String.raw`$\frac 1 2 \leq \sqrt { 2 } \pm \alpha$`)).toBe("1/2 ≤ √2 ± α");
    expect(cleanText(String.raw`\( \mathbb { R } \)  and \[ e ^ { k t } \]`)).toBe("R and e^(k t)");
  });

  test("leaves dollar amounts, code and links alone and drops markdown marks", () => {
    expect(cleanText("It costs $5 and $10 in total.")).toBe("It costs $5 and $10 in total.");
    expect(cleanText("Run `echo $HOME` then:\n```bash\nprice=$5; echo $price\n```")).toBe("Run echo $HOME then: price=$5; echo $price");
    expect(cleanText("# Title\n\n> **Note:** see [the slides](http://x.y/z) ![fig](a.png)\n\n- first\n- second\n\n---\n\n<b>bold</b>"))
      .toBe("Title Note: see the slides first second bold");
  });
});

describe("makeSnippet", () => {
  test("p.171: a clean passage with the match ranges computed after cleaning", () => {
    const snippet = makeSnippet(PAGE_171, ["partial", "fractions"]);
    expect(snippet.text).toBe(
      "Partial Fractions Let f(x) and g(x) be polynomials, then f(x) → degree n; g(x) → degree d can be written as the sum of partial fractions. Case 1: n < d 1. Factorise g over the real numbers. 2. Write…",
    );
    expect(marked(snippet)).toEqual(["Partial", "Fractions", "partial", "fractions"]);
    expect(snippet.ranges[0]).toEqual({ start: 0, end: 7 });
  });

  test("cuts around the match on word boundaries with ellipses and offsets the ranges", () => {
    const raw = `${"alpha beta gamma ".repeat(20)}the eigenvalues of the matrix decide stability ${"delta ".repeat(60)}`;
    const snippet = makeSnippet(raw, ["eigenvalues", "stability"], { lead: 20, length: 80 });
    expect(snippet.text.startsWith("…")).toBe(true);
    expect(snippet.text.endsWith("…")).toBe(true);
    expect(snippet.text.length).toBeLessThan(100);
    expect(marked(snippet)).toEqual(["eigenvalues", "stability"]);
    // Cut on a space, so no half word opens or closes it.
    expect(snippet.text).toMatch(/^…[a-z]+ /);
  });

  test("prefers the stretch where the most distinct words meet", () => {
    const raw = `limit ${"filler ".repeat(60)}the limit of a sequence converges when the sequence is bounded`;
    const snippet = makeSnippet(raw, ["limit", "sequence"], { lead: 10, length: 80 });
    expect(marked(snippet)).toContain("sequence");
    expect(marked(snippet).map((m) => m.toLowerCase())).toEqual(["limit", "sequence", "sequence"]);
  });

  test("matches case-insensitively and finds words only the cleaned text has", () => {
    expect(marked(makeSnippet("Use $f ( x )$ here", ["f(x)"]))).toEqual(["f(x)"]);
    expect(marked(makeSnippet("PARTIAL fractions", ["partial"]))).toEqual(["PARTIAL"]);
  });

  test("a passage without the words is its start, with no ranges; blank text is empty", () => {
    expect(makeSnippet("just the title words here", ["zzz"])).toEqual({ text: "just the title words here", ranges: [] });
    expect(makeSnippet("", ["a"])).toEqual({ text: "", ranges: [] });
  });

  test("a lecture window reads as it was said", () => {
    const snippet = makeSnippet("so we split it into partial fractions, and then we integrate each term", ["partial", "fractions"]);
    expect(marked(snippet)).toEqual(["partial", "fractions"]);
  });
});

describe("images in a snippet", () => {
  const cut =
    "…MAST100062026s2images/8b97466823063cdf1de40d5ffcf1ad0c25dc2df6924381fe7a7eeb27cf64e276.jpg) ![](Exercisesheet7functionsoftwovariablesMAST100062026s2...";

  test("a cut-off image's path and name are dropped, not shown or highlighted", () => {
    const { text, ranges } = makeSnippet(cut, ["mast10006"]);
    expect(text).not.toContain("images/");
    expect(text).not.toContain(".jpg");
    expect(text).not.toContain("![");
    expect(ranges).toEqual([]);
  });

  test("a whole image or link keeps only its text", () => {
    const { text } = makeSnippet("See ![fig](a/b/c.png) and [the notes](https://x.y/z) for MAST10006.", ["mast10006"]);
    expect(text).toBe("See and the notes for MAST10006.");
  });
});
