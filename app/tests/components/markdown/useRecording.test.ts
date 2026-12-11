import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import * as db from "@/lib/db";
import type { Lecture } from "@/lib/db";

const L14 = "courses/COMP10002/Course/Recordings/2024-08-21-lecture-14-quicksort";
const GONE = "courses/COMP10002/Course/Recordings/2024-08-30-lecture-17-missing";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const previous = Object.getOwnPropertyDescriptors(globalThis);

let rec: typeof import("@/components/markdown/course/useRecording");
let row: Partial<Lecture> | null;
let lookups: ReturnType<typeof spyOn>;

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeAll(async () => {
  Object.assign(globalThis, { window: dom.window, document: dom.document, CustomEvent: dom.window.CustomEvent });
  lookups = spyOn(db, "getLectureByFolder").mockImplementation(async (folder: string) =>
    folder.toLowerCase() === L14.toLowerCase() ? (row as Lecture) : null,
  );
  rec = await import("@/components/markdown/course/useRecording");
});

afterEach(() => {
  rec.resetRecordings();
  lookups.mockClear();
});

afterAll(() => {
  lookups.mockRestore();
  for (const key of ["window", "document", "CustomEvent"]) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe("recordingRow", () => {
  test("unknown until one read answers, shared by every asker, case aside", async () => {
    row = { id: "14", video_path: `${L14}/source1.mp4` };
    expect(rec.recordingRow(L14)).toBeUndefined();
    expect(rec.recordingRow(L14.toUpperCase())).toBeUndefined();
    await settle();
    expect(rec.recordingRow(L14)).toBe(row as Lecture);
    expect(rec.recordingRow(L14.toUpperCase())).toBe(row as Lecture);
    expect(lookups).toHaveBeenCalledTimes(1);
  });

  test("a folder no lecture has is null", async () => {
    rec.recordingRow(GONE);
    await settle();
    expect(rec.recordingRow(GONE)).toBeNull();
  });

  test("read again when a lecture changes or a download lands", async () => {
    row = { id: "14", video_path: null };
    rec.recordingRow(L14);
    await settle();
    // A live subscriber holds the window listeners.
    const off = rec.subscribeRecordings(() => {});
    try {
      row = { id: "14", video_path: `${L14}/source1.mp4` };
      window.dispatchEvent(new CustomEvent("oculus:lecture-downloaded", { detail: "14" }));
      await settle();
      expect(rec.recordingRow(L14)?.video_path).toBe(`${L14}/source1.mp4`);
      row = { id: "14", video_path: null };
      window.dispatchEvent(new CustomEvent("oculus:lectures-changed"));
      await settle();
      expect(rec.recordingRow(L14)?.video_path).toBeNull();
    } finally {
      off();
    }
  });
});

describe("clipVideoPath", () => {
  const lec = (video_path: string | null, video2_path: string | null) => ({ video_path, video2_path }) as Lecture;
  test("the preferred stream while it is on disk, else the one that is", () => {
    expect(rec.clipVideoPath(lec("a", "b"), 1)).toBe("a");
    expect(rec.clipVideoPath(lec("a", "b"), 2)).toBe("b");
    expect(rec.clipVideoPath(lec("a", null), 2)).toBe("a");
    expect(rec.clipVideoPath(lec(null, "b"), 1)).toBe("b");
    expect(rec.clipVideoPath(lec(null, null), 1)).toBeNull();
  });
});
