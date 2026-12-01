import { describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { LanguageIcon } from "@/components/code/languages/LanguageIcon";
import { languageIconElement } from "@/components/code/languages/iconDom";
import { LANGUAGE_MARKS, type LanguageMark } from "@/components/code/languages/marks";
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
    expect(resolveLanguage("pseudo", "")).toMatchObject({ label: "pseudo", mark: null });
    expect(resolveLanguage("xml", "")).toMatchObject({ label: "XML", mark: null });
  });

  test("every language the picker offers has a mark, but Plain text", () => {
    for (const { tag, label } of PICKER_LANGUAGES) {
      if (label === PLAIN_LABEL) expect(resolveLanguage(tag, "").mark).toBeNull();
      else expect([label, resolveLanguage(tag, "").mark?.title]).toEqual([label, expect.any(String)]);
    }
  });

  test("Java is the coffee cup, MATLAB is not Octave, and SQL is a database", () => {
    expect(markFor("Java")).toMatchObject({ title: "Java", source: "Devicon" });
    expect(markFor("Java")?.title).not.toBe("OpenJDK");
    for (const mark of [LANGUAGE_MARKS.java, LANGUAGE_MARKS.matlab, LANGUAGE_MARKS.csharp]) expect(mark.notice).toContain("Copyright (c) 2015 konpa");
    expect(resolveLanguage("matlab", "").mark).toBe(LANGUAGE_MARKS.matlab);
    expect(resolveLanguage("octave", "").mark).toBe(LANGUAGE_MARKS.octave);
    expect(resolveLanguage("cs", "").mark).toBe(LANGUAGE_MARKS.csharp);
    expect(resolveLanguage("tex", "").mark).toBe(LANGUAGE_MARKS.latex);
    for (const tag of ["sql", "mysql", "postgresql", "sqlite", "plsql"]) expect(resolveLanguage(tag, "").mark).toBe(LANGUAGE_MARKS.sql);
  });

  test("untagged code is guessed, and says so; too little stays plain", () => {
    const guessed = resolveLanguage("", "def greet(name):\n    print(name)\n    return True");
    expect(guessed).toMatchObject({ tag: "", label: "Python", auto: true, mark: LANGUAGE_MARKS.python });
    expect(resolveLanguage("", "x")).toMatchObject({ label: PLAIN_LABEL, auto: false, mark: null });
    expect(resolveLanguage("text", "def f():\n    return 1\n")).toMatchObject({ label: PLAIN_LABEL, auto: false });
  });

  test("a near-black brand mark takes the text colour", () => {
    expect(markFor("Rust")?.paths).toEqual([expect.objectContaining({ fill: null })]);
    expect(markFor("Python")?.paths[0].fill).toBe("#3776AB");
  });

  test("every mark is flat paths on its square: no gradient ids to collide", () => {
    for (const mark of Object.values(LANGUAGE_MARKS)) {
      expect(mark.paths.length).toBeGreaterThan(0);
      for (const { d, fill } of mark.paths) {
        expect(d).toMatch(/^[Mm]/);
        if (fill !== null) expect(fill).toMatch(/^#[0-9A-Fa-f]{6}$/);
      }
    }
  });
});

describe("a language's icon", () => {
  /** The viewBox and each path's shape and colour, in order. */
  const drawn = (svg: Element) => [
    svg.getAttribute("viewBox"),
    ...[...svg.querySelectorAll("path")].map((p) => [p.getAttribute("d"), p.getAttribute("fill")]),
  ];

  test("the DOM node draws what the React icon draws, for every mark", () => {
    const { document } = parseHTML("<!doctype html><html><body></body></html>");
    const had = "document" in globalThis;
    const was = Reflect.get(globalThis, "document");
    Reflect.set(globalThis, "document", document);
    try {
      for (const mark of Object.values(LANGUAGE_MARKS) as LanguageMark[]) {
        const host = document.createElement("div");
        host.innerHTML = renderToStaticMarkup(createElement(LanguageIcon, { mark }));
        const dom = languageIconElement(mark, "");
        expect(drawn(dom)).toEqual(drawn(host.querySelector("svg")!));
        expect(drawn(dom)).toEqual([`0 0 ${mark.size} ${mark.size}`, ...mark.paths.map((p) => [p.d, p.fill ?? "currentColor"])]);
      }
    } finally {
      if (had) Reflect.set(globalThis, "document", was);
      else Reflect.deleteProperty(globalThis, "document");
    }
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
