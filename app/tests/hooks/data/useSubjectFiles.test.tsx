import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { DbFile } from "@/lib/db";
import { FILE_SCRAPED_EVENT, type FileScraped } from "@/lib/pipeline/syncRunner";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function makeFile(id: number, subjectId: number, filename: string): DbFile {
  return {
    id,
    subject_id: subjectId,
    filename,
    relative_path: `courses/SUBJ/Course/${filename}`,
    file_type: "md",
    size_bytes: 100,
    category: "announcement",
    canvas_id: null,
    source_url: null,
    scraped_at: "2026-03-01 00:00:00",
    source_created_at: null,
    source_updated_at: null,
    parse_status: "none",
    parse_error: null,
    parse_error_kind: null,
    parse_error_retryable: null,
    parse_error_latching: null,
    embed_status: "none",
    embed_error: null,
    first_seen_at: "2026-03-01 00:00:00",
    last_accessed_at: null,
    page_count: null,
  };
}

// Keep all other db exports real so later test files in the same bun process are unaffected.
let readFilesImpl: ((subjectId: number) => Promise<DbFile[]>) | null = null;
const db = { ...(await import("@/lib/db")) };
mock.module("@/lib/db", () => ({
  ...db,
  getFilesForSubject: (subjectId: number) => readFilesImpl?.(subjectId) ?? db.getFilesForSubject(subjectId),
}));

const dom = parseHTML("<!doctype html><html><body></body></html>");
const globals = {
  window: dom.window,
  document: dom.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let useSubjectFiles: typeof import("@/hooks/data/useSubjectFiles").useSubjectFiles;
let root: Root;
let host: HTMLDivElement;
let latest: ReturnType<typeof useSubjectFiles>;
let snapshots: Array<{ files: number[]; loading: boolean; loaded: boolean }>;

function Probe({ subjectId }: { subjectId: number | null }) {
  latest = useSubjectFiles(subjectId);
  snapshots.push({
    files: latest.files.map((f) => f.id),
    loading: latest.loading,
    loaded: latest.loaded,
  });
  return <span>{latest.files.length}</span>;
}

function dispatchScraped(subject_id: number, relative_path = "courses/SUBJ/Course/new.md") {
  window.dispatchEvent(
    new CustomEvent<FileScraped>(FILE_SCRAPED_EVENT, {
      detail: { subject_id, canvas_id: null, relative_path },
    }),
  );
}

beforeAll(async () => {
  Object.assign(globalThis, globals);
  ({ createRoot } = await import("react-dom/client"));
  ({ useSubjectFiles } = await import("@/hooks/data/useSubjectFiles"));
});

beforeEach(() => {
  jest.useFakeTimers();
  snapshots = [];
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  readFilesImpl = null;
  jest.useRealTimers();
});

afterAll(() => {
  readFilesImpl = null;
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe("useSubjectFiles live scrape reloads", () => {
  test("reloads on FILE_SCRAPED_EVENT for its subject while keeping previous rows visible and loading false", async () => {
    const initial = deferred<DbFile[]>();
    const reload1 = deferred<DbFile[]>();
    const reload2 = deferred<DbFile[]>();
    const queue = [initial, reload1, reload2];
    const asked: number[] = [];
    readFilesImpl = (id) => {
      asked.push(id);
      return queue.shift()!.promise;
    };

    const f1 = makeFile(1, 7, "a.md");
    const f2 = makeFile(2, 7, "b.md");
    const f3 = makeFile(3, 7, "c.md");

    await act(async () => root.render(<Probe subjectId={7} />));
    expect(asked).toEqual([7]);
    expect(latest.loading).toBe(true);

    await act(async () => {
      initial.resolve([f1]);
      await initial.promise;
    });
    expect(latest.files).toEqual([f1]);
    expect(latest.loading).toBe(false);
    expect(latest.loaded).toBe(true);

    // First scrape event triggers a leading background reload without flipping loading or clearing files.
    snapshots = [];
    await act(async () => {
      dispatchScraped(7, "courses/SUBJ/Course/b.md");
    });
    expect(asked).toEqual([7, 7]);
    expect(latest.files).toEqual([f1]);
    expect(latest.loading).toBe(false);
    expect(latest.loaded).toBe(true);
    expect(snapshots.every((s) => !s.loading && s.files.length === 1)).toBe(true);

    // Events arriving during the interval coalesce into one trailing reload.
    await act(async () => {
      reload1.resolve([f1, f2]);
      await reload1.promise;
    });
    expect(latest.files).toEqual([f1, f2]);
    expect(latest.loading).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(100);
      dispatchScraped(7, "courses/SUBJ/Course/c1.md");
      jest.advanceTimersByTime(100);
      dispatchScraped(7, "courses/SUBJ/Course/c2.md");
    });
    expect(asked).toEqual([7, 7]);

    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(asked).toEqual([7, 7, 7]);
    expect(latest.files).toEqual([f1, f2]);
    expect(latest.loading).toBe(false);

    await act(async () => {
      reload2.resolve([f1, f2, f3]);
      await reload2.promise;
    });
    expect(latest.files).toEqual([f1, f2, f3]);
    expect(latest.loading).toBe(false);
  });

  test("ignores FILE_SCRAPED_EVENT for another subject", async () => {
    const asked: number[] = [];
    const f1 = makeFile(1, 7, "a.md");
    readFilesImpl = async (id) => {
      asked.push(id);
      return [f1];
    };

    await act(async () => root.render(<Probe subjectId={7} />));
    expect(asked).toEqual([7]);

    await act(async () => {
      dispatchScraped(99, "courses/OTHER/Course/x.md");
      jest.advanceTimersByTime(1000);
    });
    expect(asked).toEqual([7]);
  });

  test("cancels pending trailing scrape reload on unmount", async () => {
    const asked: number[] = [];
    const f1 = makeFile(1, 7, "a.md");
    readFilesImpl = async (id) => {
      asked.push(id);
      return [f1];
    };

    await act(async () => root.render(<Probe subjectId={7} />));
    expect(asked).toEqual([7]);

    await act(async () => {
      dispatchScraped(7, "courses/SUBJ/Course/b.md"); // leading
      jest.advanceTimersByTime(100);
      dispatchScraped(7, "courses/SUBJ/Course/c.md"); // queued trailing
    });
    expect(asked).toEqual([7, 7]);

    await act(async () => root.unmount());
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(asked).toEqual([7, 7]);
  });
});
