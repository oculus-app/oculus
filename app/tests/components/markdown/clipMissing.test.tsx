import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import * as db from "@/lib/db";
import type { Lecture } from "@/lib/db";

const REC = "courses/COMP10002/Course/Recordings";

// Other test files replace `invoke` for the run; this one answers through the
// window's Tauri internals, as the real one does, and puts the module back
// as it found it when it ends.
const tauri = { ...(await import("@tauri-apps/api/core")) };
mock.module("@tauri-apps/api/core", () => ({
  ...tauri,
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    (globalThis.window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__.invoke(cmd, args),
}));

/** A lecture row; each test names its own folder, as the transcript fetch
 *  is remembered per lecture for the session. */
const lecture = (n: string, extra: Partial<Lecture> = {}): Lecture =>
  ({
    id: `media-${n}`,
    lesson_id: `lesson-${n}`,
    subject_id: 1,
    title: `COMP10002 Lecture ${n}`,
    date: "2024-08-23",
    duration_seconds: 3000,
    intro_secs: 14,
    video_path: null,
    video2_path: null,
    has_source2: 0,
    transcript_path: null,
    folder_rel: `${REC}/lecture-${n}`,
    ...extra,
  }) as Lecture;

const VTT = "WEBVTT\n\n00:35:40.000 --> 00:35:44.000\nIt's an easy choice.\n\n00:35:44.000 --> 00:35:48.000\nTake the first thing in the array.\n";

/** What Tauri answers, per command; a command with no answer never settles. */
type Answer = (args: Record<string, unknown>) => Promise<unknown>;
let answers: Record<string, Answer> = {};
const calls: { cmd: string; args: Record<string, unknown> }[] = [];
const rows = new Map<string, Lecture | null>();

/** A promise settled from the test. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const dom = parseHTML("<!doctype html><html><body></body></html>");
const noopObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const globals = {
  window: dom.window,
  document: dom.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Text: dom.window.Text,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: noopObserver,
  IntersectionObserver: noopObserver,
  ResizeObserver: noopObserver,
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number,
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let recording: typeof import("@/components/markdown/course/useRecording");
let downloads: typeof import("@/stores/lectures/lectureDownloadStore");
let ClipCase: typeof import("@/components/markdown/course/ClipCase").ClipCase;
let courseRef: typeof import("@/components/markdown/course/refs").courseRef;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let createRoot: typeof import("react-dom/client").createRoot;
let lookups: ReturnType<typeof spyOn>;
let savePath: ReturnType<typeof spyOn>;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, {
    getComputedStyle: globals.getComputedStyle,
    matchMedia: globals.matchMedia,
    ResizeObserver: noopObserver,
    requestAnimationFrame: globals.requestAnimationFrame,
    cancelAnimationFrame: globals.cancelAnimationFrame,
    __TAURI_INTERNALS__: {
      invoke: (cmd: string, args: Record<string, unknown>) => {
        calls.push({ cmd, args });
        return answers[cmd]?.(args) ?? new Promise(() => {});
      },
      transformCallback: () => 1,
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    },
  });
  lookups = spyOn(db, "getLectureByFolder").mockImplementation(async (folder: string) => rows.get(folder) ?? null);
  savePath = spyOn(db, "updateLectureVideoPath").mockImplementation(async () => {});
  recording = await import("@/components/markdown/course/useRecording");
  downloads = await import("@/stores/lectures/lectureDownloadStore");
  ({ ClipCase } = await import("@/components/markdown/course/ClipCase"));
  ({ courseRef } = await import("@/components/markdown/course/refs"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ createRoot } = await import("react-dom/client"));
});

afterEach(() => {
  recording.resetRecordings();
  downloads.useLectureDownloads.setState({ progress: {}, active: {}, failed: {} });
  answers = {};
  calls.length = 0;
  rows.clear();
});

afterAll(() => {
  mock.module("@tauri-apps/api/core", () => tauri);
  lookups.mockRestore();
  savePath.mockRestore();
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

/** The clips mounted, one `ClipCase` per target, with their row known when
 *  `known` (as a reply drawn after its lookups would be). */
async function mount(targets: string[], known = true) {
  if (known) {
    for (const t of targets) recording.recordingRow(t.split("#")[0]);
    await new Promise((r) => setTimeout(r, 0));
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root: Root = createRoot(host);
  const items = targets.map((t, i) => {
    const ref = courseRef(t, "Choosing the pivot");
    if (ref?.kind !== "clip") throw new Error(`not a clip: ${t}`);
    return { ref, chip: <span />, key: `${t}#${i}` };
  });
  await act(async () =>
    root.render(
      <TooltipProvider>
        {items.map((item) => (
          <ClipCase key={item.key} item={item} />
        ))}
      </TooltipProvider>,
    ),
  );
  const done = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  return { host, done };
}

const target = (row: Lecture) => `${row.folder_rel}#t=2135-2225`;
const button = (el: Element, text: string) =>
  [...el.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;
const click = (b: HTMLButtonElement) => act(async () => b.dispatchEvent(new dom.window.Event("click", { bubbles: true })));

describe("a clip of a lecture with no video on disk", () => {
  test("is a clip figure whose frame names the clip and offers Download video", async () => {
    const row = lecture("15");
    rows.set(row.folder_rel!, row);
    const { host, done } = await mount([target(row)]);
    try {
      const figure = host.querySelector("figure[data-clip-figure][data-clip-missing]")!;
      expect(figure).not.toBeNull();
      const frame = figure.querySelector("[data-clip-frame]")!;
      expect(frame.textContent).toContain("Choosing the pivot");
      expect(frame.textContent).toContain("Lecture 15 · ");
      expect(frame.textContent).toContain("35:35–37:05");
      expect(button(frame, "Download video")).toBeDefined();
      // The caption row is the playable figure's.
      expect(figure.querySelector("figcaption")?.textContent).toContain("Choosing the pivot");
      expect(figure.querySelector('button[aria-label="Play clip"]')).toBeNull();
    } finally {
      await done();
    }
  });

  test("a lecture with its video never shows Download video, before or after its row arrives", async () => {
    const row = lecture("14", { video_path: `${REC}/lecture-14/source1.mp4` });
    rows.set(row.folder_rel!, row);
    const { host, done } = await mount([target(row)], false);
    try {
      expect(host.querySelector("figure[data-clip-figure]")).not.toBeNull();
      expect(host.textContent).not.toContain("Download video");
      await settle();
      expect(host.querySelector("[data-clip-missing]")).toBeNull();
      expect(host.textContent).not.toContain("Download video");
      expect(host.querySelector('button[aria-label="Play clip"]')).not.toBeNull();
    } finally {
      await done();
    }
  });

  test("Download video fetches source 1 through downloadLecture, once for every clip of the lecture", async () => {
    const row = lecture("16");
    rows.set(row.folder_rel!, row);
    const { host, done } = await mount([target(row), `${row.folder_rel}#t=60-120`]);
    try {
      const figures = host.querySelectorAll("[data-clip-missing]");
      expect(figures.length).toBe(2);
      await click(button(figures[0], "Download video")!);
      const started = calls.filter((c) => c.cmd === "echo360_download_video");
      expect(started.length).toBe(1);
      expect(started[0].args).toMatchObject({ mediaId: row.id, lessonId: row.lesson_id, source: 1 });
      // The other clip shows the same download, and has no button to start another.
      for (const f of figures) {
        expect(button(f, "Download video")).toBeUndefined();
        expect(f.textContent).toContain("Downloading… 0%");
      }
    } finally {
      await done();
    }
  });

  test("progress and the compressing phase come from the shared store, however the download started", async () => {
    const row = lecture("17");
    rows.set(row.folder_rel!, row);
    const { host, done } = await mount([target(row), `${row.folder_rel}#t=60-120`]);
    const key = downloads.dlKey(row.id, 1);
    const set = (phase: string, percent: number) =>
      act(async () =>
        downloads.useLectureDownloads.setState({
          progress: { [key]: { mediaId: row.id, source: 1, percent, phase } },
        }),
      );
    try {
      await set("downloading", 38);
      for (const f of host.querySelectorAll("[data-clip-missing]")) {
        expect(f.textContent).toContain("Downloading… 38%");
        expect(button(f, "Download video")).toBeUndefined();
      }
      await set("compressing", 100);
      for (const f of host.querySelectorAll("[data-clip-missing]")) expect(f.textContent).toContain("Compressing…");
      // Finished but the row not read again yet: still no button.
      await set("complete", 100);
      expect(host.textContent).not.toContain("Download video");
    } finally {
      await done();
    }
  });

  test("a failed download says so in the frame, with the button back", async () => {
    const row = lecture("18");
    rows.set(row.folder_rel!, row);
    const video = deferred<string>();
    answers.echo360_download_video = () => video.promise;
    const { host, done } = await mount([target(row)]);
    try {
      await click(button(host, "Download video")!);
      expect(button(host, "Download video")).toBeUndefined();
      await act(async () => {
        video.reject("Echo360 refused the download");
        await new Promise((r) => setTimeout(r, 0));
      });
      const frame = host.querySelector("[data-clip-frame]")!;
      expect(frame.querySelector('[role="alert"]')?.textContent).toBe("Download failed: Echo360 refused the download");
      expect(button(frame, "Download video")).toBeDefined();
    } finally {
      await done();
    }
  });

  test("a cancel is not a failure", async () => {
    const row = lecture("19");
    rows.set(row.folder_rel!, row);
    answers.echo360_download_video = () => Promise.reject("cancelled");
    const { host, done } = await mount([target(row)]);
    try {
      await click(button(host, "Download video")!);
      await settle();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(button(host, "Download video")).toBeDefined();
    } finally {
      await done();
    }
  });

  test("when the file lands the frame becomes the clip at rest, not playing", async () => {
    const row = lecture("20");
    rows.set(row.folder_rel!, row);
    const video = deferred<string>();
    answers.echo360_download_video = () => video.promise;
    answers.echo360_download_transcript = () => Promise.reject("not published");
    const { host, done } = await mount([target(row)]);
    try {
      await click(button(host, "Download video")!);
      const figure = host.querySelector("figure[data-clip-figure]")!;
      // The download saves the path; the event re-reads the row.
      rows.set(row.folder_rel!, { ...row, video_path: `${row.folder_rel}/source1.mp4` });
      await act(async () => {
        video.resolve(`${row.folder_rel}/source1.mp4`);
        await new Promise((r) => setTimeout(r, 0));
      });
      await settle();
      expect(savePath).toHaveBeenCalledWith(row.id, `${row.folder_rel}/source1.mp4`, 1);
      expect(host.querySelector("[data-clip-missing]")).toBeNull();
      const after = host.querySelector("figure[data-clip-figure]")!;
      expect(after).not.toBe(figure);
      expect(after.querySelector('button[aria-label="Play clip"]')).not.toBeNull();
      expect(after.querySelector("video")).toBeNull();
      expect(host.textContent).not.toContain("Download video");
    } finally {
      await done();
    }
  });

  test("the downloaded event alone flips it, for a download started elsewhere", async () => {
    const row = lecture("21");
    rows.set(row.folder_rel!, row);
    const { host, done } = await mount([target(row)]);
    try {
      expect(host.querySelector("[data-clip-missing]")).not.toBeNull();
      rows.set(row.folder_rel!, { ...row, video_path: `${row.folder_rel}/source1.mp4` });
      await act(async () => {
        window.dispatchEvent(new CustomEvent(downloads.LECTURE_DOWNLOADED_EVENT, { detail: row.id }));
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(host.querySelector("[data-clip-missing]")).toBeNull();
      expect(host.querySelector('button[aria-label="Play clip"]')).not.toBeNull();
    } finally {
      await done();
    }
  });
});

describe("the quote under a clip not downloaded", () => {
  test("reads the transcript the row names", async () => {
    const row = lecture("22", { transcript_path: `${REC}/lecture-22/transcript.vtt` });
    rows.set(row.folder_rel!, row);
    answers.echo360_read_transcript = () => Promise.resolve(VTT);
    const { host, done } = await mount([target(row)]);
    try {
      await settle();
      expect(calls.some((c) => c.cmd === "echo360_download_transcript")).toBe(false);
      expect(host.querySelector("[data-clip-quote]")?.textContent).toContain("“It's an easy choice. Take the first thing in the array.”");
    } finally {
      await done();
    }
  });

  test("with no transcript on the row, fetches one as the player does, its two lines kept meanwhile", async () => {
    const row = lecture("23");
    rows.set(row.folder_rel!, row);
    const fetch = deferred<string>();
    answers.echo360_download_transcript = () => fetch.promise;
    answers.echo360_read_transcript = () => Promise.resolve(VTT);
    const { host, done } = await mount([target(row)]);
    try {
      const asked = calls.filter((c) => c.cmd === "echo360_download_transcript");
      expect(asked.length).toBe(1);
      expect(asked[0].args).toEqual({ lessonId: row.lesson_id, mediaId: row.id, canvasCourseId: row.subject_id });
      const quote = host.querySelector("[data-clip-quote]")!;
      expect(quote).not.toBeNull();
      expect(quote.textContent).toBe("");
      await act(async () => {
        fetch.resolve(`${row.folder_rel}/transcript.vtt`);
        await new Promise((r) => setTimeout(r, 0));
      });
      await settle();
      expect(host.querySelector("[data-clip-quote]")?.textContent).toContain("It's an easy choice.");
    } finally {
      await done();
    }
  });

  test("a lecture with no transcript to fetch has no quote", async () => {
    const row = lecture("24");
    rows.set(row.folder_rel!, row);
    answers.echo360_download_transcript = () => Promise.reject("not published yet");
    const { host, done } = await mount([target(row)]);
    try {
      await settle();
      expect(host.querySelector("[data-clip-missing]")).not.toBeNull();
      expect(host.querySelector("[data-clip-quote]")).toBeNull();
    } finally {
      await done();
    }
  });
});
