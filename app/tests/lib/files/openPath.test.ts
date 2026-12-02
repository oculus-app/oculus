import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import * as db from "@/lib/db";
import type { DbFile } from "@/lib/db";
import { TOP_LEVEL } from "@/lib/files/libraryLayout";
import * as pathMoves from "@/lib/files/pathMoves";
import { OUTPUTS_DIR } from "@/lib/files/statePaths";

const KINDS = ["md", "csv", "py", "svg", "png", "pdf", "docx", "xlsx", "mp4", "txt", "html", "zip", "key", "psd", "7z", "mp3"] as const;

type Place = {
  label: string;
  path: (ext: string) => string;
  row: (ext: string, id: number) => DbFile | null;
  expectedHref: (path: string) => string;
};

const mkRow = (id: number, subjectId: number, relativePath: string, category: string): DbFile =>
  ({
    id,
    subject_id: subjectId,
    filename: relativePath.split("/").pop()!,
    relative_path: relativePath,
    category,
  }) as DbFile;

const PLACES: Place[] = [
  {
    label: "subject folder",
    path: (ext) => `courses/SUBJ10001/Notes/item.${ext}`,
    row: (ext, id) => mkRow(id, 3, `courses/SUBJ10001/Notes/item.${ext}`, ext === "md" ? "document" : "upload"),
    expectedHref: (path) => `/subjects/3/file?path=${encodeURIComponent(path)}`,
  },
  {
    label: "Course/Files",
    path: (ext) => `courses/SUBJ10001/Course/Files/item.${ext}`,
    row: (ext, id) => mkRow(id, 3, `courses/SUBJ10001/Course/Files/item.${ext}`, "file"),
    expectedHref: (path) => `/subjects/3/file?path=${encodeURIComponent(path)}`,
  },
  {
    label: "upload",
    path: (ext) => `courses/SUBJ10001/Uploads/item.${ext}`,
    row: (ext, id) => mkRow(id, 3, `courses/SUBJ10001/Uploads/item.${ext}`, "upload"),
    expectedHref: (path) => `/subjects/3/file?path=${encodeURIComponent(path)}`,
  },
  {
    label: "top-level Drive",
    path: (ext) => `Archive/item.${ext}`,
    row: (ext, id) => mkRow(id, TOP_LEVEL.id, `Archive/item.${ext}`, ext === "md" ? "document" : "upload"),
    expectedHref: (path) => `/drive/.file?path=${encodeURIComponent(path)}`,
  },
  {
    label: "agent outputs",
    path: (ext) => `${OUTPUTS_DIR}/item.${ext}`,
    row: () => null,
    expectedHref: (path) => `/preview?path=${encodeURIComponent(path)}`,
  },
  {
    label: "library file with no row",
    path: (ext) => `courses/SUBJ10001/Dropped/item.${ext}`,
    row: () => null,
    expectedHref: (path) => `/preview?path=${encodeURIComponent(path)}`,
  },
];

let fileHref: typeof import("@/lib/files/openFile").fileHref;
let openKnown: typeof import("@/lib/files/openFile").openKnown;
let openPath: typeof import("@/lib/files/openFile").openPath;
let useTabStore: typeof import("@/stores/shell/tabStore").useTabStore;

type OpenCall = { where: "side" | "tab"; href: string; state: unknown };
let opened: OpenCall[] = [];
let accessedIds: number[] = [];
const rowsByPath = new Map<string, DbFile>();

let origPushSide: ReturnType<typeof useTabStore.getState>["pushSide"];
let origAddTab: ReturnType<typeof useTabStore.getState>["addTab"];
let origTabs: ReturnType<typeof useTabStore.getState>["tabs"];
let origActiveId: ReturnType<typeof useTabStore.getState>["activeId"];

let spies: { mockRestore(): void }[] = [];
const previous = Object.getOwnPropertyDescriptors(globalThis);

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeAll(async () => {
  const dom = parseHTML("<html><body></body></html>");
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.document,
    CustomEvent: dom.window.CustomEvent,
  });

  ({ useTabStore } = await import("@/stores/shell/tabStore"));
  ({ fileHref, openKnown, openPath } = await import("@/lib/files/openFile"));

  const state = useTabStore.getState();
  origPushSide = state.pushSide;
  origAddTab = state.addTab;
  origTabs = state.tabs;
  origActiveId = state.activeId;

  useTabStore.setState({
    tabs: [{ id: 1, path: "/new", canBack: false, canForward: false, side: null, focus: "main" }],
    activeId: 1,
    pushSide: (_tabId, href, routeState) => {
      opened.push({ where: "side", href, state: routeState });
    },
    addTab: (href, routeState) => {
      opened.push({ where: "tab", href, state: routeState });
      return 99;
    },
  });

  spies = [
    spyOn(db, "getFileByRelativePath").mockImplementation(async (path) => rowsByPath.get(path) ?? null),
    spyOn(db, "getLectureByFolder").mockImplementation(async () => null),
    spyOn(db, "markFileAccessed").mockImplementation(async (id) => {
      accessedIds.push(id);
    }),
    spyOn(pathMoves, "resolveMoved").mockImplementation(async () => null),
  ];
});

afterAll(() => {
  for (const spy of spies) spy.mockRestore();
  useTabStore.setState({
    tabs: origTabs,
    activeId: origActiveId,
    pushSide: origPushSide,
    addTab: origAddTab,
  });
  for (const key of ["window", "document", "CustomEvent"]) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

beforeEach(() => {
  opened = [];
  accessedIds = [];
  rowsByPath.clear();
});

describe("fileHref", () => {
  test("every kind and place follows the one rule: row to its file page, no row to /preview", () => {
    let id = 1;
    for (const place of PLACES) {
      for (const ext of KINDS) {
        const path = place.path(ext);
        const row = place.row(ext, id++);
        expect([place.label, ext, fileHref(path, row)]).toEqual([place.label, ext, place.expectedHref(path)]);
      }
    }
  });
});

describe("openKnown", () => {
  test("opens every kind and place beside on click and in a tab on ⌘-click with the exact same route", () => {
    let id = 100;
    for (const place of PLACES) {
      for (const ext of KINDS) {
        opened = [];
        accessedIds = [];
        const path = place.path(ext);
        const row = place.row(ext, id++);
        const expected = place.expectedHref(path);

        openKnown(path, row, { newTab: false });
        openKnown(path, row, { newTab: true });

        expect(opened).toEqual([
          { where: "side", href: expected, state: undefined },
          { where: "tab", href: expected, state: undefined },
        ]);
        if (row) expect(accessedIds).toEqual([row.id, row.id]);
        else expect(accessedIds).toEqual([]);
      }
    }
  });

  test("carries locate into router state on both click and ⌘-click without touching access when rowless", () => {
    const path = `${OUTPUTS_DIR}/report.pdf`;
    const locate = { page: 4, seq: 1 };

    openKnown(path, null, { locate, newTab: false });
    openKnown(path, null, { locate, newTab: true });

    const expected = `/preview?path=${encodeURIComponent(path)}`;
    expect(opened).toEqual([
      { where: "side", href: expected, state: { locate } },
      { where: "tab", href: expected, state: { locate } },
    ]);
    expect(accessedIds).toEqual([]);
  });
});

describe("openPath", () => {
  test("routes every kind and place identically on click and ⌘-click, and never records access without a row", async () => {
    let id = 500;
    for (const place of PLACES) {
      for (const ext of KINDS) {
        opened = [];
        accessedIds = [];
        rowsByPath.clear();
        const path = place.path(ext);
        const row = place.row(ext, id++);
        if (row) rowsByPath.set(path, row);
        const expected = place.expectedHref(path);

        openPath(path, { newTab: false });
        openPath(path, { newTab: true });
        await flush();

        expect(opened).toEqual([
          { where: "side", href: expected, state: undefined },
          { where: "tab", href: expected, state: undefined },
        ]);
        if (row) expect(accessedIds).toEqual([row.id, row.id]);
        else expect(accessedIds).toEqual([]);
      }
    }
  });

  test("follows a parsed .md back to its source PDF row on both click and ⌘-click", async () => {
    const pdfPath = "courses/SUBJ10001/Course/Files/slides.pdf";
    const mdPath = "courses/SUBJ10001/Course/Files/slides.md";
    const pdfRow = mkRow(42, 3, pdfPath, "file");
    rowsByPath.set(pdfPath, pdfRow);

    openPath(mdPath, { newTab: false });
    openPath(mdPath, { newTab: true });
    await flush();

    const expected = `/subjects/3/file?path=${encodeURIComponent(pdfPath)}`;
    expect(opened).toEqual([
      { where: "side", href: expected, state: undefined },
      { where: "tab", href: expected, state: undefined },
    ]);
    expect(accessedIds).toEqual([42, 42]);
  });

  test("carries locate into /preview for a rowless agent PDF without recording file access", async () => {
    const path = `${OUTPUTS_DIR}/summary.pdf`;
    const locate = { page: 2, seq: 7 };

    openPath(path, { locate, newTab: false });
    openPath(path, { locate, newTab: true });
    await flush();

    const expected = `/preview?path=${encodeURIComponent(path)}`;
    expect(opened).toEqual([
      { where: "side", href: expected, state: { locate } },
      { where: "tab", href: expected, state: { locate } },
    ]);
    expect(accessedIds).toEqual([]);
  });
});
