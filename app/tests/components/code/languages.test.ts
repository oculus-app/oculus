import { describe, expect, test } from "bun:test";

import { LANGUAGE_MARKS } from "@/components/code/languages/marks";
import {
  PICKER_LANGUAGES,
  PLAIN_LABEL,
  isCurrent,
  markFor,
  resolveLanguage,
  searchLanguages,
} from "@/components/code/languages/languages";

describe("a fence's language", () => {
  test("a tag names its language, mark and all, by any alias", () => {
    expect(resolveLanguage("py", "")).toMatchObject({ tag: "py", label: "Python", auto: false, mark: LANGUAGE_MARKS.python });
    expect(resolveLanguage("c++", "").label).toBe("C++");
    expect(resolveLanguage("cpp", "").mark).toBe(LANGUAGE_MARKS.cpp);
    expect(resolveLanguage("bash", "").label).toBe("Shell");
    expect(resolveLanguage("sh", "").mark).toBe(LANGUAGE_MARKS.shell);
    expect(resolveLanguage("ts title=a.ts", "").label).toBe("TypeScript");
  });

  test("a language with no mark has none, and is still named", () => {
    expect(resolveLanguage("matlab", "")).toMatchObject({ label: "MATLAB", mark: null });
    expect(resolveLanguage("sql", "")).toMatchObject({ label: "SQL", mark: null });
    expect(resolveLanguage("pseudo", "")).toMatchObject({ label: "pseudo", mark: null });
  });

  test("untagged code is guessed, and says so; too little stays plain", () => {
    const guessed = resolveLanguage("", "def greet(name):\n    print(name)\n    return True");
    expect(guessed).toMatchObject({ tag: "", label: "Python", auto: true, mark: LANGUAGE_MARKS.python });
    expect(resolveLanguage("", "x")).toMatchObject({ label: PLAIN_LABEL, auto: false, mark: null });
    expect(resolveLanguage("text", "def f():\n    return 1\n")).toMatchObject({ label: PLAIN_LABEL, auto: false });
  });

  test("a near-black brand mark takes the text colour", () => {
    expect(markFor("Rust")?.hex).toBeNull();
    expect(markFor("Python")?.hex).toBe("#3776AB");
    for (const mark of Object.values(LANGUAGE_MARKS)) expect(mark.path).toMatch(/^[Mm]/);
  });
});

describe("the language picker's list", () => {
  test("a search finds by name, tag or keyword, in list order", () => {
    expect(searchLanguages("").length).toBe(PICKER_LANGUAGES.length);
    expect(searchLanguages("py").map((l) => l.label)).toEqual(["Python"]);
    expect(searchLanguages("sh").map((l) => l.label)).toContain("Shell");
    expect(searchLanguages("script").map((l) => l.label)).toEqual(["JavaScript", "TypeScript"]);
    expect(searchLanguages("zzz")).toEqual([]);
  });

  test("the current language is checked: the tag's, or Plain text for untagged code", () => {
    const current = (info: string, code = "") => PICKER_LANGUAGES.filter((l) => isCurrent(l, resolveLanguage(info, code))).map((l) => l.label);
    expect(current("py")).toEqual(["Python"]);
    expect(current("cpp")).toEqual(["C++"]);
    expect(current("")).toEqual([PLAIN_LABEL]);
    expect(current("", "def greet(name):\n    print(name)\n    return True")).toEqual([PLAIN_LABEL]);
  });
});
