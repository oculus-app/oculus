import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  GOTO_GROUPS,
  GOTO_PAGES,
  matchPages,
  meaningfulWords,
  pageTitle,
} from "@/lib/search/gotoPages";
import { SETTINGS_PAGES } from "@/lib/search/settings";

const titles = (q: string) => matchPages(q).map((m) => pageTitle(m.page));

describe("the page list", () => {
  test("every page has a description, words, a group and a unique route", () => {
    const paths = new Set<string>();
    for (const p of GOTO_PAGES) {
      expect(p.description.length).toBeGreaterThan(8);
      expect(p.words.length).toBeGreaterThanOrEqual(4);
      expect(GOTO_GROUPS).toContain(p.group);
      expect(p.path.startsWith("/")).toBe(true);
      expect(paths.has(p.path)).toBe(false);
      paths.add(p.path);
    }
  });

  test("every Settings page is there once, under its own route", () => {
    for (const s of SETTINGS_PAGES) {
      const found = GOTO_PAGES.filter((p) => p.path === `/settings/${s.id}`);
      expect(found).toHaveLength(1);
      expect(found[0].crumbs).toEqual(["Settings", s.label]);
    }
  });

  test("every route is one the route table has", () => {
    const routes = readFileSync(new URL("../../../src/routes.tsx", import.meta.url), "utf8");
    for (const p of GOTO_PAGES) {
      const segments = p.path.split("/").filter(Boolean);
      for (const seg of segments) expect(routes).toContain(`path: "${seg}"`);
    }
  });
});

describe("matching", () => {
  test("an empty field lists every page, in group order", () => {
    const all = matchPages("");
    expect(all).toHaveLength(GOTO_PAGES.length);
    const groups = all.map((m) => m.page.group);
    expect(groups).toEqual([...groups].sort((a, b) => GOTO_GROUPS.indexOf(a) - GOTO_GROUPS.indexOf(b)));
  });

  test("filler words say nothing", () => {
    expect(meaningfulWords("make the app dark")).toEqual(["dark"]);
    expect(matchPages("make the app")).toHaveLength(GOTO_PAGES.length);
  });

  test("by name", () => {
    expect(titles("calendar")[0]).toBe("Calendar");
    expect(titles("pronunc")[0]).toBe("Studio · Pronunciation");
    expect(titles("recent")[0]).toBe("Drive · Recent");
  });

  test("by what it does", () => {
    expect(titles("make the app dark")[0]).toBe("Settings · Appearance");
    expect(titles("zoom")).toEqual([]);
    expect(titles("login")[0]).toBe("Settings · Canvas");
    expect(titles("flashcards")[0]).toBe("Revision · Review");
    expect(titles("mispronounced")[0]).toBe("Studio · Pronunciation");
  });

  test("a trailing s is forgiven", () => {
    expect(titles("tasks")[0]).toBe("Tasks");
    expect(titles("themes")).toContain("Settings · Appearance");
  });

  test("a word still being typed matches by its start", () => {
    expect(titles("dar")[0]).toBe("Settings · Appearance");
  });

  test("the row says which typed words matched", () => {
    const [best] = matchPages("make the app dark");
    expect(best.matched).toEqual(["dark"]);
  });

  test("more matched words and a better match rank first", () => {
    expect(titles("dark mode")[0]).toBe("Settings · Appearance");
    expect(titles("sync lectures").slice(0, 2)).toContain("Sync");
    const order = matchPages("theme");
    const name = order.findIndex((m) => pageTitle(m.page) === "Studio · Themes");
    const word = order.findIndex((m) => pageTitle(m.page) === "Settings · Appearance");
    expect(name).toBeLessThan(word);
  });

  test("nonsense matches nothing", () => {
    expect(matchPages("flibbertigibbet")).toEqual([]);
    expect(matchPages("zzz qqq")).toEqual([]);
  });
});
