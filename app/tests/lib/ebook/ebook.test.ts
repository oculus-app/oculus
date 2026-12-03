import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { chapterDocument, CHAPTER_POLICY, needsWhitePage, type FrameLook } from "@/lib/ebook/frame";
import { LINK_URL, linkIndex, linkTarget } from "@/lib/ebook/links";
import { loadPlace, PLACE_KEY, PLACE_LIMIT, savePlace } from "@/lib/ebook/place";

// An e-book chapter's links, its frame document, and where a book was left.

const CHAPTERS = [
  { id: "item7", title: "Strings and languages", path: "OEBPS/Text/ch05.xhtml" },
  { id: "ch06", title: "Regular languages", path: "OEBPS/Text/Part 2/ch06.xhtml" },
  { id: "x-1", title: "Nondeterminism", path: "OEBPS/notes.xhtml" },
];
const FROM = "OEBPS/Text/ch05.xhtml";

describe("where a chapter's link leads", () => {
  test("another chapter, by the file the link names from this chapter, whatever its id", () => {
    expect(linkTarget("Part%202/ch06.xhtml#def-2.1", FROM, CHAPTERS)).toEqual({ kind: "chapter", id: "ch06", fragment: "def-2.1" });
    expect(linkTarget("./../notes.xhtml", FROM, CHAPTERS)).toEqual({ kind: "chapter", id: "x-1", fragment: null });
    expect(linkTarget("/OEBPS/notes.xhtml?v=2", FROM, CHAPTERS)).toEqual({ kind: "chapter", id: "x-1", fragment: null });
    expect(linkTarget("../ch05.xhtml#sec2", CHAPTERS[1].path, CHAPTERS)).toEqual({ kind: "chapter", id: "item7", fragment: "sec2" });
    // Its own file is this chapter, a place in it.
    expect(linkTarget("ch05.xhtml#sec2", FROM, CHAPTERS)).toEqual({ kind: "chapter", id: "item7", fragment: "sec2" });
  });

  test("a file that is no chapter's is nothing, however like one it looks", () => {
    for (const nothing of ["ch06.xhtml", "item7.xhtml", "item7", "CH05.xhtml", "../../../ch05.xhtml", "notes.xhtml"]) {
      expect([nothing, linkTarget(nothing, FROM, CHAPTERS)]).toEqual([nothing, null]);
    }
  });

  test("a place in this chapter, a web page, or nothing", () => {
    expect(linkTarget("#fig-2.1", FROM, CHAPTERS)).toEqual({ kind: "here", fragment: "fig-2.1" });
    expect(linkTarget("?q#fig-2.1", FROM, CHAPTERS)).toEqual({ kind: "here", fragment: "fig-2.1" });
    expect(linkTarget("https://example.org/dfa", FROM, CHAPTERS)).toEqual({ kind: "web", url: "https://example.org/dfa" });
    expect(linkTarget("HTTP://example.org", FROM, CHAPTERS)).toEqual({ kind: "web", url: "HTTP://example.org" });
    for (const nothing of ["mailto:a@b.c", "javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "//evil.example/x", "appendix.xhtml", "#", ""]) {
      expect([nothing, linkTarget(nothing, FROM, CHAPTERS)]).toEqual([nothing, null]);
    }
  });

  test("the frame's address carries the link's index back", () => {
    expect(linkIndex(`${LINK_URL}3`)).toBe(3);
    expect(linkIndex("about:srcdoc")).toBeNull();
    expect(linkIndex(`${LINK_URL}x`)).toBeNull();
    expect(linkIndex("about:blank#x")).toBeNull();
  });
});

const dom = parseHTML("<!doctype html><html><body></body></html>");
const saved = Object.getOwnPropertyDescriptor(globalThis, "DOMParser");
beforeAll(() => {
  Object.defineProperty(globalThis, "DOMParser", { value: dom.window.DOMParser, configurable: true, writable: true });
});
afterAll(() => {
  if (saved) Object.defineProperty(globalThis, "DOMParser", saved);
  else Reflect.deleteProperty(globalThis, "DOMParser");
});

const LOOK: FrameLook = {
  dark: true,
  background: "#2e3440",
  foreground: "#eceff4",
  muted: "#a0a8b7",
  brand: "#88c0d0",
  border: "#434c5e",
  fonts: "",
};

describe("a chapter's frame document", () => {
  const html =
    '<!DOCTYPE html><html><head><title>2</title><style>p{color:#111}</style></head><body><h1>2 · Regular languages</h1>' +
    '<a href="ch01.xhtml" target="_blank">back</a><a href="#fig">figure</a><a href="https://example.org">web</a><p id="fig">x</p></body></html>';
  const built = () => chapterDocument(html, LOOK);

  test("every link is rewritten to the frame's address and its index kept", () => {
    const { doc, links } = built();
    expect(links).toEqual(["ch01.xhtml", "#fig", "https://example.org"]);
    expect(doc).toContain(`href="${LINK_URL}0"`);
    expect(doc).toContain(`href="${LINK_URL}2"`);
    expect(doc).not.toContain('href="ch01.xhtml"');
    expect(doc).not.toContain("target=");
  });

  test("nothing loads, and the book's own styles come after the base", () => {
    const { doc } = built();
    expect(doc).toContain(CHAPTER_POLICY);
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("p{color:#111}"));
    expect(doc.indexOf(":where(html)")).toBeLessThan(doc.indexOf("p{color:#111}"));
    expect(doc).toContain("background:#2e3440");
    expect(doc).toContain("color-scheme:dark");
    expect(doc.startsWith("<!DOCTYPE html>")).toBe(true);
  });
});

describe("a book's colours the app's ground can't carry", () => {
  test("black text on the dark ground, or the app's light text on a white page", () => {
    expect(needsWhitePage("rgb(0, 0, 0)", ["rgba(0, 0, 0, 0)", "rgb(46, 52, 64)"])).toBe(true);
    expect(needsWhitePage("rgb(236, 239, 244)", ["rgb(255, 255, 255)", "rgb(46, 52, 64)"])).toBe(true);
    expect(needsWhitePage("rgb(236, 239, 244)", ["rgba(0, 0, 0, 0)", "rgb(46, 52, 64)"])).toBe(false);
    expect(needsWhitePage("rgb(17, 17, 17)", ["rgb(250, 250, 250)"])).toBe(false);
  });
});

describe("where a book was left", () => {
  const store = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  beforeAll(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
      configurable: true,
      writable: true,
    });
  });
  afterAll(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  beforeEach(() => store.clear());

  test("a book reopens at its chapter and how far down it", () => {
    savePlace("courses/X/reader.epub", { chapter: "ch02.xhtml", fraction: 0.4 });
    expect(loadPlace("courses/X/reader.epub")).toEqual({ chapter: "ch02.xhtml", fraction: 0.4 });
    expect(loadPlace("courses/X/other.epub")).toBeNull();
  });

  test("only the most recent books are kept", () => {
    for (let i = 0; i < PLACE_LIMIT + 5; i++) savePlace(`book${i}.epub`, { chapter: "c", fraction: 0 }, 1000 + i);
    expect(Object.keys(JSON.parse(store.get(PLACE_KEY)!))).toHaveLength(PLACE_LIMIT);
    expect(loadPlace("book0.epub")).toBeNull();
    expect(loadPlace(`book${PLACE_LIMIT + 4}.epub`)).toEqual({ chapter: "c", fraction: 0 });
  });

  test("a damaged store or entry reads as none", () => {
    store.set(PLACE_KEY, "{not json");
    expect(loadPlace("a.epub")).toBeNull();
    store.set(PLACE_KEY, JSON.stringify({ "a.epub": { chapter: 3, fraction: "x" }, "b.epub": { chapter: "c", fraction: 7 } }));
    expect(loadPlace("a.epub")).toBeNull();
    expect(loadPlace("b.epub")).toEqual({ chapter: "c", fraction: 1 });
    // A broken store is replaced on the next save.
    store.set(PLACE_KEY, "[]");
    savePlace("a.epub", { chapter: "c", fraction: 0.5 });
    expect(loadPlace("a.epub")).toEqual({ chapter: "c", fraction: 0.5 });
  });

  test("storage that throws leaves the book at its start", () => {
    const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    const keep = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", { value: throwing, configurable: true, writable: true });
    expect(() => savePlace("a.epub", { chapter: "c", fraction: 0.2 })).not.toThrow();
    expect(loadPlace("a.epub")).toBeNull();
    Object.defineProperty(globalThis, "localStorage", { value: keep, configurable: true, writable: true });
  });
});
