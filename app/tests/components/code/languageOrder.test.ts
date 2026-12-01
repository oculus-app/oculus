import { describe, expect, test } from "bun:test";

import { PICKER_LANGUAGES, searchLanguages } from "@/components/code/languages/languages";
import { countUses, entryFor, languagesIn, pickerLanguageOf, pickerRows, type LanguageUses } from "@/components/code/languages/order";

const labels = (rows: { label: string }[]) => rows.map((r) => r.label);
const catalogue = labels([...PICKER_LANGUAGES]);

describe("a fence's picker language", () => {
  test("a tag, an alias the grammar knows or a picker search word finds the entry", () => {
    expect(pickerLanguageOf("python")?.tag).toBe("python");
    expect(pickerLanguageOf("py")?.tag).toBe("python");
    expect(pickerLanguageOf("  JS extra words")?.tag).toBe("javascript");
    expect(pickerLanguageOf("sh")?.tag).toBe("bash");
    expect(pickerLanguageOf("octave")?.tag).toBe("matlab");
    expect(pickerLanguageOf("c++")?.tag).toBe("cpp");
  });

  test("untagged, plain and unlisted fences name none", () => {
    expect(pickerLanguageOf("")).toBeNull();
    expect(pickerLanguageOf("text")).toBeNull();
    expect(pickerLanguageOf("plain")).toBeNull();
    expect(pickerLanguageOf("mermaid")).toBeNull();
    expect(pickerLanguageOf("elixir")).toBeNull();
  });
});

describe("the languages a message uses", () => {
  test("each closed fence's language, once per message", () => {
    const text = "see\n```java\na\n```\nand\n```py\nb\n```\n```java\nc\n```";
    expect(languagesIn(text)).toEqual(["java", "python"]);
  });

  test("untagged and unclosed fences count nothing", () => {
    expect(languagesIn("```\nx\n```")).toEqual([]);
    expect(languagesIn("```rust\nfn main() {}")).toEqual([]);
    expect(languagesIn("no code")).toEqual([]);
  });

  test("a use adds one and stamps the time", () => {
    const once = countUses({}, ["java", "python"], 10);
    expect(once).toEqual({ java: { count: 1, last: 10 }, python: { count: 1, last: 10 } });
    expect(countUses(once, ["java"], 20)).toEqual({ java: { count: 2, last: 20 }, python: { count: 1, last: 10 } });
  });
});

describe("the default row", () => {
  /** The rows for the default `tag`, with no history. */
  const rows = (tag: string) => pickerRows("", {}, entryFor(tag));

  test("plain text leads when there is no default, and is not listed twice", () => {
    const [first, ...rest] = rows("");
    expect(first.label).toBe("Plain text");
    expect(rest.some((l) => l.tag === "")).toBe(false);
    expect(rest.length).toBe(PICKER_LANGUAGES.length - 1);
  });

  test("a picker language leads by its tag or an alias, in the picker's spelling", () => {
    expect(rows("python")[0]).toMatchObject({ tag: "python", label: "Python" });
    expect(rows("py")[0]).toMatchObject({ tag: "python", label: "Python" });
    expect(rows("py").filter((l) => l.tag === "python").length).toBe(1);
  });

  test("a tag the picker does not list still leads, as a header names it", () => {
    const [first, ...rest] = rows("elixir");
    expect(first.tag).toBe("elixir");
    expect(rest.length).toBe(PICKER_LANGUAGES.length);
  });
});

describe("the list's order", () => {
  const uses: LanguageUses = { java: { count: 2, last: 5 }, python: { count: 1, last: 9 }, rust: { count: 1, last: 3 } };

  test("with no history it is the catalogue, the default first", () => {
    expect(labels(pickerRows("", {}))).toEqual(catalogue);
    expect(labels(pickerRows("", {}, entryFor("go"))).slice(0, 3)).toEqual(["Go", "Plain text", "Python"]);
  });

  test("the default, then the used ones most used first (recent use breaks ties), then the catalogue", () => {
    const rows = labels(pickerRows("", uses, entryFor("")));
    expect(rows.slice(0, 6)).toEqual(["Plain text", "Java", "Python", "Rust", "R", "MATLAB"]);
    expect(rows.length).toBe(PICKER_LANGUAGES.length);
    expect(new Set(rows).size).toBe(rows.length);
  });

  test("a used default is listed once, first", () => {
    const rows = labels(pickerRows("", uses, entryFor("python")));
    expect(rows.slice(0, 4)).toEqual(["Python", "Java", "Rust", "Plain text"]);
    expect(rows.filter((r) => r === "Python").length).toBe(1);
  });

  test("with no default (the header picker outside a composer) the used ones lead", () => {
    expect(labels(pickerRows("", uses)).slice(0, 4)).toEqual(["Java", "Python", "Rust", "Plain text"]);
  });

  test("a query lists the matches, the used ones first, with no default", () => {
    const plain = labels(searchLanguages("ru"));
    expect(plain).toEqual(["Rust", "Ruby"]);
    expect(labels(pickerRows("ru", { ruby: { count: 1, last: 1 } }, entryFor("go")))).toEqual(["Ruby", "Rust"]);
    expect(labels(pickerRows("zzz", uses, entryFor("")))).toEqual([]);
  });
});
