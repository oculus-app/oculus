import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Root } from "react-dom/client";
import * as db from "@/lib/db";
import type { Lecture } from "@/lib/db";

const REC = "courses/COMP10002/Course/Recordings";
const L14 = `${REC}/2024-08-21-lecture-14-quicksort`;
const L15 = `${REC}/2024-08-23-lecture-15-quicksort-analysis`;
const L16 = `${REC}/2024-08-28-lecture-16-heaps`;
const GONE = `${REC}/2024-08-30-lecture-17-missing`;
const PDF = "courses/COMP10002/Course/Files/lec05.pdf";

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
let lookups: ReturnType<typeof spyOn>;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, {
    getComputedStyle: globals.getComputedStyle,
    matchMedia: globals.matchMedia,
    ResizeObserver: noopObserver,
    requestAnimationFrame: globals.requestAnimationFrame,
    cancelAnimationFrame: globals.cancelAnimationFrame,
    // Tauri as far as a figure reaches: nothing it asks for ever answers.
    __TAURI_INTERNALS__: {
      invoke: () => new Promise(() => {}),
      transformCallback: () => 1,
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    },
  });
  lookups = spyOn(db, "getLectureByFolder").mockImplementation(async (folder: string) => ROWS[folder.toLowerCase()] ?? null);
  recording = await import("@/components/markdown/course/useRecording");
  ({ CompactMd } = await import("@/components/markdown/MdComponents"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ createRoot } = await import("react-dom/client"));
});

afterEach(() => recording.resetRecordings());

afterAll(() => {
  lookups.mockRestore();
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const clip = (folder: string, from: number, to: number, caption = "A clip") => `![${caption}](${folder}#t=${from}-${to})`;
const slide = (page: number, caption = "A slide") => `![${caption}](${PDF}#page=${page})`;

/** Every folder's row read, as a reply rendered after its lookups would see. */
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

describe("a reply paragraph of course pictures", () => {
  test("drawn in order: the slide's figure, the two clips as one set, a second slide as its chip", async () => {
    await known(L14, L15);
    const html = render([slide(40), clip(L14, 2601, 2770), clip(L15, 1484, 1546), slide(47)].join("\n"));
    const doc = parseHTML(`<div>${html}</div>`).document;
    const top = [...doc.querySelector("div.md-compact")!.children].map((el) =>
      el.matches("figure[data-clip-figure]")
        ? "figure"
        : el.matches("figure[data-slide-figure]")
          ? "slide"
          : el.matches("div[data-clip-set]")
            ? "set"
            : el.tagName === "P" && el.querySelector("[data-path]")
              ? "chip"
              : el.tagName,
    );
    // A reply shows one slide (`course/cap.ts`).
    expect(top).toEqual(["slide", "set", "chip"]);
  });

  test("a clip of a downloaded lecture is a figure with its caption row and stretch", async () => {
    await known(L14);
    const html = render(clip(L14, 2601, 2770, "Partition traced"));
    expect(html).toContain("data-clip-figure");
    expect(html).toContain("aspect-video");
    expect(html).toContain("Partition traced");
    expect(html).toContain("Lecture 14 · ");
    expect(html).toContain("43:21–46:10");
    expect(html).toContain('aria-label="Play clip"');
    // The stretch's length on the poster.
    expect(html).toContain(">2:49<");
  });

  test("a clip of a lecture with no video on disk is a figure offering Download video", async () => {
    await known(L16);
    const html = render(clip(L16, 10, 70, "Heaps"));
    expect(html).toContain("data-clip-missing");
    expect(html).toContain("Download video");
    expect(html).toContain("0:10–1:10");
    expect(html).not.toContain('aria-label="Play clip"');
  });

  test("an image inside a sentence stays a chip", async () => {
    await known(L14);
    const html = render(`The trace is at ${clip(L14, 2601, 2770)} in Lecture 14.`);
    expect(html).not.toContain("data-clip-figure");
    expect(html).toContain(`data-path="${L14}#t=2601-2770"`);
    expect(html).toContain(" · 43:21");
  });

  test("while the lecture row is unknown the clip already draws its figure", () => {
    const html = render(clip(L14, 2601, 2770));
    expect(html).toContain("data-clip-figure");
    expect(html).not.toContain("data-clip-quote");
    expect(html).not.toContain('aria-label="Play clip"');
  });
});

describe("each fallback is the chip MdImage draws", () => {
  const chipOnly = (html: string, path: string) => {
    expect(html).not.toContain("data-clip-figure");
    // The chip carries the whole citation, so it shows its page or time.
    expect(html).toContain(`data-path="${path}#`);
    expect(html).toMatch(/^<div[^>]*><p class="text-sm text-foreground\/90 leading-relaxed my-3">/);
  };

  test("a clip whose recording no lecture has", async () => {
    await known(GONE);
    chipOnly(render(clip(GONE, 10, 70)), GONE);
  });
});

describe("a figure survives the reply streaming on below it", () => {
  test("the same figure element, still playing, after new text renders", async () => {
    await known(L14);
    const mount = document.body.appendChild(document.createElement("div"));
    const root: Root = createRoot(mount);
    const frame = (children: ReactNode) => <TooltipProvider>{children}</TooltipProvider>;
    const head = ["Here is the trace:", clip(L14, 2601, 2770)].join("\n\n");
    try {
      await act(async () => root.render(frame(<CompactMd text={head} />)));
      const figure = mount.querySelector("figure[data-clip-figure]")!;
      expect(figure).not.toBeNull();
      const play = figure.querySelector('button[aria-label="Play clip"]') as HTMLButtonElement;
      await act(async () => play.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
      // Pressed: the poster waits for the player under it (the media server
      // never answers here), and takes no more clicks.
      expect(figure.querySelector('button[aria-label="Play clip"]')).toBeNull();
      expect(figure.querySelector("div[data-clip-poster] .animate-spin")).not.toBeNull();

      for (const more of ["The loop", "The loop stops when `next` reaches `fg`.", "The loop stops when `next` reaches `fg`.\n\nThen it recurs."]) {
        await act(async () => root.render(frame(<CompactMd text={`${head}\n\n${more}`} />)));
        expect(mount.querySelector("figure[data-clip-figure]")).toBe(figure);
        expect(figure.querySelector("div[data-clip-poster] .animate-spin")).not.toBeNull();
      }
    } finally {
      await act(async () => root.unmount());
      mount.remove();
    }
  });
});

describe("the lecture chip", () => {
  test("names a known recording by its short label, with its time", async () => {
    await known(L15);
    const html = render(`It is at \`${L15}#t=1484\`.`);
    expect(html).toContain(`data-path="${L15}#t=1484"`);
    expect(html).toContain("Lecture 15<span class=\"tabular-nums\"> · 24:44</span>");
  });

  test("keeps the folder's name until the row arrives, and for a folder no lecture has", async () => {
    const before = render(`It is at \`${L15}#t=1484\`.`);
    expect(before).not.toContain("Lecture 15<");
    await known(GONE);
    const gone = render(`It is at \`${GONE}#t=10\`.`);
    expect(gone).toContain(`data-path="${GONE}#t=10"`);
    expect(gone).not.toContain("Lecture 17<");
  });

  test("leaves a chip for anything that is not a recording folder as it was", async () => {
    await known(L14);
    const html = render(`See \`${PDF}#page=40\` and \`${L14}/source1.mp4\`.`);
    expect(html).toContain("lec05.pdf");
    expect(html).toContain("source1.mp4");
    expect(html).not.toContain("Lecture 14");
    expect(lookups.mock.calls.every(([f]) => String(f).startsWith(REC) && !String(f).endsWith(".mp4"))).toBe(true);
  });
});
