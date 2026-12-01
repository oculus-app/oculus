import { describe, expect, test } from "bun:test";

import { PICKER_LANGUAGES } from "@/components/code/languages/languages";
import { entryFor, pickerRows } from "@/components/code/languages/order";
import { whyLabel } from "@/components/harness/composer/insert/defaultLanguage";

/** The + menu's rows for the default `tag`, with no history. */
const rows = (tag: string) => pickerRows("", {}, entryFor(tag));

describe("the + menu's languages", () => {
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

  test("the default's row says why", () => {
    expect(whyLabel("question")).toBe("This question");
    expect(whyLabel("last")).toBe("Last used");
    expect(whyLabel(null)).toBe("Default");
  });
});
