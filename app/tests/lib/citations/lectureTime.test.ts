import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import * as db from "@/lib/db";
import type { Lecture } from "@/lib/db";
import {
  parseCitation,
  fullCitation,
  citationText,
  splitLibraryHref,
} from "@/lib/citations/parse";
import { resolvedNow, resolveCitation } from "@/lib/citations/resolve";
import { lecturePagePath } from "@/lib/lectures/pagePath";
test("lecture time survives parsing, resolution and copying", () => {
  const shape = parseCitation("courses/X/Course/Recordings/2026-08-04-intro#t=723.5")!;
  expect(shape).toMatchObject({
    kind: "path",
    path: "courses/X/Course/Recordings/2026-08-04-intro",
    at: 723.5,
  });
  expect(resolvedNow(shape)).toMatchObject({ at: 723.5 });
  expect(citationText(fullCitation("courses/X/Course/Recordings/2026-08-04-intro#t=723.5")!)).toBe(
    "courses/X/Course/Recordings/2026-08-04-intro#t=723.5",
  );
});
test("lecture time routes preserve zero and omit invalid values", () => {
  const lecture = { id: "recording-1", subject_id: 1, title: "Calculus" };
  expect(lecturePagePath(lecture, 0)).toContain("&at=0");
  expect(lecturePagePath(lecture, 723)).toContain("&at=723");
  expect(lecturePagePath(lecture, -1)).not.toContain("&at=");
  expect(lecturePagePath(lecture, NaN)).not.toContain("&at=");
});

describe("lecture time ranges", () => {
  const folder = "courses/COMP10002/Course/Recordings/2026-08-04-intro";

  test("parses #t=<from>-<to> across href hash, query, decimals and zero start", () => {
    const raw = `${folder}#t=1484-1530`;
    expect(splitLibraryHref(raw)).toEqual({ path: folder, query: "", hash: "#t=1484-1530" });

    const shape = parseCitation(raw)!;
    expect(shape).toEqual({ kind: "path", path: folder, at: 1484, until: 1530 });
    expect(resolvedNow(shape)).toMatchObject({ path: folder, at: 1484, until: 1530 });

    const full = fullCitation(raw)!;
    expect(full).toMatchObject({ path: folder, at: 1484, until: 1530 });
    expect(citationText(full)).toBe(raw);

    const decimal = fullCitation(`${folder}#t=723.5-810.25`)!;
    expect(decimal).toMatchObject({ path: folder, at: 723.5, until: 810.25 });
    expect(citationText(decimal)).toBe(`${folder}#t=723.5-810.25`);

    const fromZero = fullCitation("courses/X/lecture.mp4?v=2#t=0-45")!;
    expect(fromZero).toMatchObject({ path: "courses/X/lecture.mp4", at: 0, until: 45 });
    expect(citationText(fromZero)).toBe("courses/X/lecture.mp4#t=0-45");
  });

  test("tail resolution preserves both at and until", async () => {
    const tailShape = parseCitation("Course/Files/lecture-range-test.mp4#t=120-185")!;
    expect(tailShape).toEqual({
      kind: "tail",
      tail: "Course/Files/lecture-range-test.mp4",
      at: 120,
      until: 185,
    });
    const spy = spyOn(db, "findFilesByTail").mockImplementation(async (tail) =>
      tail === "Course/Files/lecture-range-test.mp4"
        ? ([{ relative_path: "courses/X/Course/Files/lecture-range-test.mp4" }] as db.DbFile[])
        : [],
    );
    try {
      const resolved = await resolveCitation(tailShape);
      expect(resolved).toMatchObject({
        path: "courses/X/Course/Files/lecture-range-test.mp4",
        at: 120,
        until: 185,
      });
      expect(resolvedNow(tailShape)).toMatchObject({
        path: "courses/X/Course/Files/lecture-range-test.mp4",
        at: 120,
        until: 185,
      });
    } finally {
      spy.mockRestore();
    }
  });

  test("drops until when end is not after start", () => {
    for (const [suffix, expectedAt] of [
      ["#t=1500-1500", 1500],
      ["#t=1530-1484", 1530],
      ["#t=10-0", 10],
      ["#t=0-0", 0],
    ] as const) {
      const shape = parseCitation(`${folder}${suffix}`)!;
      expect(shape).toEqual({ kind: "path", path: folder, at: expectedAt });
      expect("until" in shape).toBe(false);

      const full = fullCitation(`${folder}${suffix}`)!;
      expect(full.at).toBe(expectedAt);
      expect(full.until).toBeUndefined();
      expect("until" in full).toBe(false);
      expect(citationText(full)).toBe(`${folder}#t=${expectedAt}`);
    }
  });

  test("keeps existing line, page and moment parsing unchanged", () => {
    expect(fullCitation("courses/X/Course/Files/notes.md:97")).toMatchObject({
      path: "courses/X/Course/Files/notes.md",
      line: { from: 97, to: 97 },
    });
    expect(fullCitation("courses/X/Course/Files/notes.md:10-20")).toMatchObject({
      path: "courses/X/Course/Files/notes.md",
      line: { from: 10, to: 20 },
    });
    expect(fullCitation("courses/X/Course/Files/slides.pdf#page=12")).toMatchObject({
      path: "courses/X/Course/Files/slides.pdf",
      page: 12,
    });
    const moment = fullCitation(`${folder}#t=1445`)!;
    expect(moment).toMatchObject({ path: folder, at: 1445 });
    expect("until" in moment).toBe(false);
    expect(citationText(moment)).toBe(`${folder}#t=1445`);
  });

  describe("openCitation", () => {
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    let openCitation: typeof import("@/lib/files/openFile").openCitation;
    let useTabStore: typeof import("@/stores/shell/tabStore").useTabStore;

    beforeAll(async () => {
      const dom = parseHTML("<html><body></body></html>");
      Object.assign(globalThis, {
        window: dom.window,
        document: dom.document,
        CustomEvent: dom.window.CustomEvent,
      });
      ({ useTabStore } = await import("@/stores/shell/tabStore"));
      // A copy of its own: another test file replaces `openCitation` on the
      // shared module for the whole run (`saveToDriveAction.test.tsx`).
      const own: string = "../../../src/lib/files/openFile.ts?lectureTime";
      ({ openCitation } = await import(own));
    });

    afterAll(() => {
      for (const key of ["window", "document", "CustomEvent"]) {
        const descriptor = previous[key as keyof typeof globalThis];
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    });

    test("opens a lecture range at its start time", async () => {
      const lecture = { id: "rec-15", subject_id: 7, title: "Lecture 15" } as Lecture;
      const opened: { where: "side" | "tab"; href: string; state?: unknown }[] = [];
      const prev = useTabStore.getState();
      const lectureSpy = spyOn(db, "getLectureByFolder").mockImplementation(async (f) => (f === folder ? lecture : null));
      useTabStore.setState({
        tabs: [{ id: 1, path: "/chat", canBack: false, canForward: false, side: null, focus: "main" }],
        activeId: 1,
        pushSide: (_tabId, href, state) => {
          opened.push({ where: "side", href, state });
        },
        addTab: (href, state) => {
          opened.push({ where: "tab", href, state });
          return 2;
        },
      });
      try {
        const cite = fullCitation(`${folder}#t=1484-1530`)!;
        openCitation(cite, false);
        openCitation(cite, true);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        const expected = lecturePagePath(lecture, 1484);
        expect(expected).toContain("&at=1484");
        expect(expected).not.toContain("1530");
        expect(opened.map(({ where, href }) => ({ where, href }))).toEqual([
          { where: "side", href: expected },
          { where: "tab", href: expected },
        ]);
        // The end of the range rides in router state, with no phrase.
        for (const o of opened) {
          expect(o.state).toMatchObject({ mark: { from: 1484, to: 1530 } });
          expect((o.state as { mark: { phrase?: string } }).mark.phrase).toBeUndefined();
        }
      } finally {
        lectureSpy.mockRestore();
        useTabStore.setState({
          tabs: prev.tabs,
          activeId: prev.activeId,
          pushSide: prev.pushSide,
          addTab: prev.addTab,
        });
      }
    });
  });
});
