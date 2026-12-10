import { describe, expect, test } from "bun:test";
import {
  escapeStep,
  isSearchPath,
  mostRecentSearchTab,
  moveFocus,
  opensBeside,
  searchModeOf,
} from "@/lib/search/searchTab";
import { recentKey } from "@/stores/shell/recentTabsStore";

describe("search tab paths", () => {
  test("a path is a Search page at /search and below it", () => {
    expect(isSearchPath("/search")).toBe(true);
    expect(isSearchPath("/search/types")).toBe(true);
    expect(isSearchPath("/search?x=1")).toBe(true);
    expect(isSearchPath("/searching")).toBe(false);
    expect(isSearchPath("/subjects/1/search")).toBe(false);
  });

  test("a mode is named by the second segment, anything else is the start", () => {
    expect(searchModeOf("/search")).toBeNull();
    expect(searchModeOf("/search/goto")).toBe("goto");
    expect(searchModeOf("/search/content")).toBe("content");
    expect(searchModeOf("/search/nonsense")).toBeNull();
  });

  test("Search never joins the Recent trail", () => {
    expect(recentKey("/search")).toBeNull();
    expect(recentKey("/search/types")).toBeNull();
  });
});

describe("mostRecentSearchTab", () => {
  test("the highest id whose main pane is on Search", () => {
    const tabs = [
      { id: 3, path: "/search" },
      { id: 9, path: "/calendar" },
      { id: 7, path: "/search/subjects" },
      { id: 5, path: "/search" },
    ];
    expect(mostRecentSearchTab(tabs)).toBe(7);
  });

  test("undefined when no tab is on Search", () => {
    expect(mostRecentSearchTab([{ id: 1, path: "/new" }])).toBeUndefined();
    expect(mostRecentSearchTab([])).toBeUndefined();
  });
});

describe("escapeStep", () => {
  test("closes the side panel first, then clears, then goes up", () => {
    expect(escapeStep({ sideOpen: true, query: "x", mode: "types" })).toBe("close-side");
    expect(escapeStep({ sideOpen: false, query: "x", mode: "types" })).toBe("clear");
    expect(escapeStep({ sideOpen: false, query: "", mode: "types" })).toBe("up");
  });

  test("at the start with nothing typed it does nothing", () => {
    expect(escapeStep({ sideOpen: false, query: "", mode: null })).toBe("none");
    expect(escapeStep({ sideOpen: false, query: "abc", mode: null })).toBe("clear");
  });
});

describe("moveFocus", () => {
  test("down walks the rows and stops at the last", () => {
    expect(moveFocus(-1, "ArrowDown", 3)).toBe(0);
    expect(moveFocus(1, "ArrowDown", 3)).toBe(2);
    expect(moveFocus(2, "ArrowDown", 3)).toBeNull();
  });

  test("up from the first row returns to the field", () => {
    expect(moveFocus(2, "ArrowUp", 3)).toBe(1);
    expect(moveFocus(0, "ArrowUp", 3)).toBe("field");
  });

  test("no rows, no move", () => {
    expect(moveFocus(-1, "ArrowDown", 0)).toBeNull();
  });
});

describe("opensBeside", () => {
  test("lectures, files and Ed posts open beside; subjects and pages in the pane", () => {
    expect(opensBeside("/subjects/3/lecture?id=abc&t=x")).toBe(true);
    expect(opensBeside("/subjects/3/file?path=courses%2Fa.pdf")).toBe(true);
    expect(opensBeside("/drive/.file?path=a.pdf")).toBe(true);
    expect(opensBeside("/subjects/3")).toBe(false);
    expect(opensBeside("/settings/appearance")).toBe(false);
    expect(opensBeside("/search/types")).toBe(false);
  });
});
