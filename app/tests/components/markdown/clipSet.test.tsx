import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Root } from "react-dom/client";
import * as db from "@/lib/db";
import type { Lecture } from "@/lib/db";
import * as media from "@/lib/lectures/media";

// Folders of this file's own, so no other test's session caches (posters,
// media URLs) answer for them.
const REC = "courses/COMP10002/Course/Recordings";
const L14 = `${REC}/2024-08-21-lecture-14-set`;
const L15 = `${REC}/2024-08-23-lecture-15-set`;
const L16 = `${REC}/2024-08-28-lecture-16-set-not-downloaded`;
const GONE = `${REC}/2024-08-30-lecture-17-set-missing`;

const lecture = (id: string, folder: string, extra: Partial<Lecture> = {}): Lecture =>
  ({
    id,
    lesson_id: `lesson-${id}`,
    subject_id: 1,
    title: `COMP10002 Lecture ${id}`,
    date: "2024-08-21",
    duration_seconds: 3000,
    intro_secs: 14,
    echo_intro_secs: 14,
    capture_secs: 3000,
    video_path: `${folder}/source1.mp4`,
    video2_path: null,
    has_source2: 0,
    transcript_path: null,
    folder_rel: folder,
    progress_seconds: 0,
    last_watched_at: null,
    completed: 0,
    synced_at: "2024-09-01",
    chapter_status: null,
    chaptered_at: null,
    chapter_error: null,
    content_end_seconds: null,
    content_end_quote: null,
    content_end_status: null,
    content_end_error: null,
    ...extra,
  }) as Lecture;

const ROWS: Record<string, Lecture | null> = {
  [L14.toLowerCase()]: lecture("14", L14),
  [L15.toLowerCase()]: lecture("15", L15),
  [L16.toLowerCase()]: lecture("16", L16, { video_path: null }),
  [GONE.toLowerCase()]: null,
};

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
  HTMLFormElement: dom.window.HTMLFormElement,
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
let CompactMd: typeof import("@/components/markdown/MdComponents").CompactMd;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let createRoot: typeof import("react-dom/client").createRoot;
let spies: { mockRestore(): void }[] = [];

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, {
    getComputedStyle: globals.getComputedStyle,
    matchMedia: globals.matchMedia,
    ResizeObserver: noopObserver,
    requestAnimationFrame: globals.requestAnimationFrame,
    cancelAnimationFrame: globals.cancelAnimationFrame,
    // Tauri as far as a set reaches: nothing it asks for ever answers.
    __TAURI_INTERNALS__: {
      invoke: () => new Promise(() => {}),
      transformCallback: () => 1,
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    },
  });
  // A media element that never loads: enough for the player to mount.
  const proto = Object.getPrototypeOf(dom.document.createElement("video"));
  Object.assign(proto, { play: () => Promise.resolve(), pause() {}, load() {} });
  for (const key of ["readyState", "currentTime", "duration", "playbackRate", "volume"] as const)
    Object.defineProperty(proto, key, { configurable: true, writable: true, value: key === "volume" || key === "playbackRate" ? 1 : 0 });
  Object.defineProperty(proto, "paused", { configurable: true, get: () => true });
  spies = [
    spyOn(db, "getLectureByFolder").mockImplementation(async (folder: string) => ROWS[folder.toLowerCase()] ?? null),
    spyOn(media, "mediaSrc").mockImplementation(async (path: string) => `http://127.0.0.1:1/t?path=${encodeURIComponent(path)}`),
  ];
  recording = await import("@/components/markdown/course/useRecording");
  ({ CompactMd } = await import("@/components/markdown/MdComponents"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ createRoot } = await import("react-dom/client"));
});

afterEach(() => recording.resetRecordings());

afterAll(() => {
  for (const spy of spies) spy.mockRestore();
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const clip = (folder: string, from: number, to: number, caption: string) => `![${caption}](${folder}#t=${from}-${to})`;
const THREE = [
  clip(L14, 2601, 2770, "Partition traced"),
  clip(L14, 2900, 2960, "The loop ends"),
  clip(L15, 1484, 1546, "The worst case"),
];

async function known(...folders: string[]) {
  for (const f of folders) recording.recordingRow(f);
  await new Promise((r) => setTimeout(r, 0));
}

const render = (text: string) =>
  renderToStaticMarkup(
    <TooltipProvider>
      <CompactMd text={text} />
    </TooltipProvider>,
  );

/** A reply mounted for clicks; `show` renders new text into it. */
async function mounted(text: string) {
  const mount = document.body.appendChild(document.createElement("div"));
  const root: Root = createRoot(mount);
  const show = (md: string) =>
    act(async () =>
      root.render(
        <TooltipProvider>
          <CompactMd text={md} />
        </TooltipProvider>,
      ),
    );
  await show(text);
  const q = <T extends Element = HTMLElement>(sel: string) => mount.querySelector(sel) as T | null;
  const rows = () => [...mount.querySelectorAll("button[data-clip-row]")] as HTMLButtonElement[];
  const click = (el: Element | null) =>
    act(async () => {
      el!.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
  const caption = () => q("figcaption")?.textContent ?? "";
  const close = async () => {
    await act(async () => root.unmount());
    mount.remove();
  };
  return { mount, show, q, rows, click, caption, close };
}

/** Lets the media URL's promise settle into the player. */
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe("a run of clips is one set", () => {
  test("one frame holding the first clip, and a list of them all", async () => {
    await known(L14, L15);
    const doc = parseHTML(`<div>${render(THREE.join("\n"))}</div>`).document;
    const set = doc.querySelectorAll("div[data-clip-set]");
    expect(set.length).toBe(1);
    expect(set[0].querySelectorAll("figure[data-clip-figure]").length).toBe(1);
    expect(set[0].querySelector("figcaption")!.textContent).toContain("Partition traced");
    expect(set[0].querySelector("figcaption")!.textContent).toContain("43:21–46:10");
    const rows = [...set[0].querySelectorAll("button[data-clip-row]")];
    expect(rows.map((r) => r.textContent)).toEqual([
      "2:49Partition tracedLecture 14 · 43:21–46:10",
      "1:00The loop endsLecture 14 · 48:20–49:20",
      "1:02The worst caseLecture 15 · 24:44–25:46",
    ]);
    expect(rows.map((r) => r.getAttribute("aria-current"))).toEqual(["true", null, null]);
    expect(set[0].querySelector("[data-clip-list]")!.textContent).toContain("3 clips · 4:51");
    // A row is one control.
    expect(set[0].querySelectorAll("button[data-clip-row] button").length).toBe(0);
  });

  test("while the lecture rows are unknown the set already draws, with its rows", () => {
    const html = render(THREE.join("\n"));
    expect(html).toContain("data-clip-set");
    expect(html.match(/data-clip-row/g)?.length).toBe(3);
  });

  test("a single clip is still a figure of its own", async () => {
    await known(L14);
    const html = render(THREE[0]);
    expect(html).toContain("data-clip-figure");
    expect(html).not.toContain("data-clip-set");
    expect(html).not.toContain("data-clip-row");
  });

  test("a recording no lecture has leaves the set and is its chip under it", async () => {
    await known(L14, L15, GONE);
    const doc = parseHTML(`<div>${render([THREE[0], THREE[2], clip(GONE, 10, 70, "Gone")].join("\n"))}</div>`).document;
    const set = doc.querySelector("div[data-clip-set]")!;
    expect(set.querySelectorAll("button[data-clip-row]").length).toBe(2);
    const last = set.lastElementChild!;
    expect(last.tagName).toBe("P");
    expect(last.querySelector(`[data-path="${GONE}#t=10-70"]`)).not.toBeNull();
  });

  test("with one clip left that a lecture has, each clip is drawn on its own", async () => {
    await known(L14, GONE);
    const html = render([THREE[0], clip(GONE, 10, 70, "Gone")].join("\n"));
    expect(html).not.toContain("data-clip-set");
    expect(html).toContain("data-clip-figure");
    expect(html).toContain(`data-path="${GONE}#t=10-70"`);
  });
});

describe("picking a row", () => {
  test("at rest swaps the clip in the frame and stays at rest", async () => {
    await known(L14, L15);
    const r = await mounted(THREE.join("\n"));
    try {
      await r.click(r.rows()[2]);
      expect(r.caption()).toContain("The worst case");
      expect(r.caption()).toContain("24:44–25:46");
      expect(r.rows().map((b) => b.getAttribute("aria-current"))).toEqual([null, null, "true"]);
      expect(r.q('button[aria-label="Play clip"]')).not.toBeNull();
      expect(r.q("video")).toBeNull();
    } finally {
      await r.close();
    }
  });

  test("while playing, a clip of the same lecture re-seeks the same <video>; another lecture changes it", async () => {
    await known(L14, L15);
    const r = await mounted(THREE.join("\n"));
    try {
      await r.click(r.q('button[aria-label="Play clip"]'));
      await settle();
      const video = r.q<HTMLVideoElement>("video");
      expect(video).not.toBeNull();
      expect(video!.getAttribute("src")).toContain(encodeURIComponent(`${L14}/source1.mp4`));

      await r.click(r.rows()[1]);
      expect(r.caption()).toContain("The loop ends");
      expect(r.q("video")).toBe(video);
      // The new stretch waits under its poster until the player has a frame of it.
      expect(r.q("div[data-clip-poster] .animate-spin")).not.toBeNull();

      await r.click(r.rows()[2]);
      await settle();
      const other = r.q<HTMLVideoElement>("video");
      expect(other).not.toBeNull();
      expect(other).not.toBe(video);
      expect(other!.getAttribute("src")).toContain(encodeURIComponent(`${L15}/source1.mp4`));
    } finally {
      await r.close();
    }
  });

  test("a clip whose lecture has no video on disk shows Download video in the frame and stops the player", async () => {
    await known(L14, L16);
    const r = await mounted([THREE[0], clip(L16, 600, 660, "Heaps")].join("\n"));
    try {
      await r.click(r.q('button[aria-label="Play clip"]'));
      await settle();
      expect(r.q("video")).not.toBeNull();
      await r.click(r.rows()[1]);
      expect(r.q("video")).toBeNull();
      const frame = r.q("[data-clip-frame]")!;
      expect(frame.textContent).toContain("Heaps");
      expect(frame.textContent).toContain("Download video");
      expect(r.q('button[aria-label="Play clip"]')).toBeNull();
      // Picked back, the first clip is at rest.
      await r.click(r.rows()[0]);
      expect(r.q('button[aria-label="Play clip"]')).not.toBeNull();
      expect(r.q("video")).toBeNull();
    } finally {
      await r.close();
    }
  });

  test("the arrow keys move between rows", async () => {
    await known(L14, L15);
    const r = await mounted(THREE.join("\n"));
    try {
      // linkedom keeps no focus: record which row is asked to take it.
      let focused: Element | null = null;
      for (const row of r.rows()) row.focus = () => void (focused = row);
      const [first, second] = r.rows();
      await act(async () => {
        const down = new dom.window.Event("keydown", { bubbles: true });
        Object.defineProperty(down, "key", { value: "ArrowDown" });
        first.dispatchEvent(down);
      });
      expect(focused).toBe(second);
    } finally {
      await r.close();
    }
  });
});

describe("a set survives the reply streaming on", () => {
  test("a clip appended while one plays keeps the same frame and player", async () => {
    await known(L14, L15);
    const r = await mounted(THREE.slice(0, 2).join("\n"));
    try {
      const set = r.q("div[data-clip-set]");
      await r.click(r.q('button[aria-label="Play clip"]'));
      await settle();
      const video = r.q("video");
      expect(video).not.toBeNull();
      await r.show(THREE.join("\n"));
      await r.show(`${THREE.join("\n")}\n\nStart with the first.`);
      expect(r.q("div[data-clip-set]")).toBe(set);
      expect(r.q("video")).toBe(video);
      expect(r.rows().length).toBe(3);
    } finally {
      await r.close();
    }
  });
});
