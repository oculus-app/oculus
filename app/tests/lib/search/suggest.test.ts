import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnglishWords } from "@/lib/search/englishWords";
import { resolveSuggestion } from "@/lib/search/didYouMean";
import {
  buildVocabulary,
  editDistance,
  mergeVocabularies,
  suggestQuery,
  vocabularyFromText,
  type VocabEntry,
} from "@/lib/search/suggest";

const english = parseEnglishWords(
  readFileSync(join(import.meta.dir, "../../../src/lib/search/englishWords.txt"), "utf8"),
);

/** A slice of the MAST10006 course's words. */
const COURSE: VocabEntry[] = [
  ["partial", 400], ["fractions", 380], ["fraction", 120], ["substitution", 300], ["derivative", 500],
  ["integral", 900], ["integration", 700], ["fubini", 40, true], ["theorem", 600], ["series", 350],
  ["convergence", 200], ["differentiation", 150], ["tangent", 90], ["matrix", 60],
];
const course = buildVocabulary(COURSE);
const suggest = (q: string, vocab = course, words: typeof english | null = english) =>
  suggestQuery(q, vocab, words)?.query ?? null;

describe("suggestQuery", () => {
  test("corrects a misspelt word to the course's word", () => {
    expect(suggest("partail")).toBe("partial");
    expect(suggest("fubni")).toBe("Fubini");
    expect(suggest("subsitution")).toBe("substitution");
    expect(suggest("derivitive")).toBe("derivative");
    expect(suggest("fractons")).toBe("fractions");
  });

  test("leaves a known word, and one still being typed, alone", () => {
    expect(suggest("partial fractions")).toBeNull();
    expect(suggest("partia")).toBeNull();
    expect(suggest("deriv")).toBeNull();
  });

  test("a real English word the course never uses is not corrected", () => {
    expect(english.hasPrefix("matrices")).toBe(true);
    expect(suggest("matrices")).toBeNull();
    // Without the list the same word could be taken for a typo of a course word.
    const near = buildVocabulary([["series", 10]]);
    expect(suggest("serves", near, null)).toBe("series");
    expect(suggest("serves", near)).toBeNull();
  });

  test("skips short words, words with digits and stop words", () => {
    const vocab = buildVocabulary([["wish", 9], ["fractions", 9], ["limit", 9]]);
    expect(suggest("fub", course)).toBeNull();
    expect(suggest("lim", vocab, null)).toBeNull();
    expect(suggest("fract1ons", vocab, null)).toBeNull();
    expect(suggest("mast10006", vocab, null)).toBeNull();
    expect(suggest("x2y", vocab, null)).toBeNull();
    expect(suggest("with", vocab, null)).toBeNull();
  });

  test("nothing close, or the wrong first letter, is no suggestion", () => {
    expect(suggest("xqzvk")).toBeNull();
    expect(suggest("artial")).toBeNull();
    // Two edits is too far for a word under eight letters.
    expect(suggest("intgrl")).toBeNull();
  });

  test("eight letters or more may be two edits off", () => {
    expect(suggest("diferentation")).toBe("differentiation");
    expect(editDistance("diferentation", "differentiation", 2)).toBe(2);
  });

  test("a swap of two letters is one edit", () => {
    expect(editDistance("partail", "partial", 1)).toBe(1);
    expect(editDistance("abc", "xyz", 1)).toBeGreaterThan(1);
  });

  test("keeps the capitalisation typed, and names are capitalised", () => {
    expect(suggest("Partail")).toBe("Partial");
    expect(suggest("PARTAIL")).toBe("PARTIAL");
    expect(suggest("fubni")).toBe("Fubini");
  });

  test("keeps the other words, the spacing and the punctuation", () => {
    const s = suggestQuery('  the "partail",  fractons of x ', course, english)!;
    expect(s.query).toBe('  the "partial",  fractions of x ');
    expect(s.words).toEqual(["partial", "fractions"]);
    expect(s.parts.filter((p) => p.changed).map((p) => p.text)).toEqual(["partial", "fractions"]);
    expect(s.parts.map((p) => p.text).join("")).toBe(s.query);
  });

  test("a tie goes to the more frequent word", () => {
    const star = buildVocabulary([["stay", 5], ["star", 50]]);
    const stay = buildVocabulary([["stay", 50], ["star", 5]]);
    expect(suggest("stat", star, null)).toBe("star");
    expect(suggest("stat", stay, null)).toBe("stay");
  });

  test("fewer edits beat a more frequent word", () => {
    const vocab = buildVocabulary([["integrals", 1], ["integral", 1], ["integrate", 900]]);
    expect(suggest("integrel", vocab, null)).toBe("integral");
  });

  test("substring matching knows a word inside another", () => {
    const words: VocabEntry[] = [["fractions", 5], ["rations", 5]];
    expect(suggest("ractions", buildVocabulary(words), null)).toBe("rations");
    expect(suggest("ractions", buildVocabulary(words, { substring: true }), null)).toBeNull();
  });
});

describe("vocabularies", () => {
  test("a merge adds the counts and keeps the names", () => {
    const a = buildVocabulary([["fubini", 2, true], ["series", 3]]);
    const b = buildVocabulary([["series", 4], ["tangent", 1]], { substring: true });
    const merged = mergeVocabularies([a, b]);
    expect(merged.counts.get("series")).toBe(7);
    expect(merged.counts.get("tangent")).toBe(1);
    expect(merged.proper.has("fubini")).toBe(true);
    expect(merged.proper.has("series")).toBe(false);
    expect(merged.substring).toBe(true);
    expect(merged.sorted).toEqual(["fubini", "series", "tangent"]);
    expect(merged.byInitial.get("s")).toEqual(["series"]);
  });

  test("text gives the words said at least twice", () => {
    const v = vocabularyFromText(["Fubini lets us swap", "swap the order, Fubini, ok"], { substring: true });
    expect([...v.counts]).toEqual([["fubini", 2], ["swap", 2]].sort() as [string, number][]);
    expect(v.substring).toBe(true);
    expect(vocabularyFromText(["once only"], { minCount: 1 }).counts.size).toBe(2);
  });
});

describe("the English word list", () => {
  test("decodes to sorted lowercase words", () => {
    const small = parseEnglishWords("# header\n0apple\n3le\n0bird\n");
    expect(small.hasPrefix("appl")).toBe(true);
    expect(small.hasPrefix("apple")).toBe(true);
    expect(small.hasPrefix("appll")).toBe(false);
    expect(small.hasPrefix("bir")).toBe(true);
    expect(small.hasPrefix("cat")).toBe(false);
  });

  test("is the list it says it is", () => {
    const text = readFileSync(join(import.meta.dir, "../../../src/lib/search/englishWords.txt"), "utf8");
    expect(text).toContain("SCOWL");
    expect(text).toContain("Kevin Atkinson");
    for (const word of ["matrices", "eigenvalue", "integral", "algorithm"]) expect(english.hasPrefix(word)).toBe(true);
    expect(english.hasPrefix("partail")).toBe(false);
    expect(english.hasPrefix("fubni")).toBe(false);
  });
});

describe("resolveSuggestion", () => {
  test("offers the correction only when it finds something", async () => {
    const asked: string[] = [];
    const found = await resolveSuggestion("partail fractions", course, english, (q) => {
      asked.push(q);
      return q === "partial fractions";
    });
    expect(found?.query).toBe("partial fractions");
    expect(asked).toEqual(["partial fractions"]);
    expect(await resolveSuggestion("partail fractions", course, english, async () => false)).toBeNull();
  });

  test("asks nothing when no word needs correcting", async () => {
    let calls = 0;
    const search = () => (calls++, true);
    expect(await resolveSuggestion("partial fractions", course, english, search)).toBeNull();
    expect(await resolveSuggestion("matrices", course, english, search)).toBeNull();
    expect(await resolveSuggestion("xqzvk", course, english, search)).toBeNull();
    expect(calls).toBe(0);
  });
});
