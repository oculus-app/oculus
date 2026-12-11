import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Root } from "react-dom/client";
import * as db from "@/lib/db";
import type { Lecture } from "@/lib/db";

const FILES = "courses/COMP10002/Course/Files";
const PDF = `${FILES}/lec05.pdf`;
const OLD = "courses/COMP10002/Files/lec05.pdf";
const BEAMER = `${FILES}/lec01.pdf`;
const NOTES = `${FILES}/notes.pdf`;
const GONE = `${FILES}/gone.pdf`;
const LOCKED = `${FILES}/locked.pdf`;
const REC = "courses/COMP10002/Course/Recordings";
const L14 = `${REC}/2024-08-21-lecture-14-quicksort`;
const L15 = `${REC}/2024-08-23-lecture-15-quicksort-analysis`;

const page = (width: number, height: number, count = 58) => Array.from({ length: count }, () => ({ width, height }));
/** `pdf_open` as Rust answers it, by path. */
const PDFS: Record<string, { pages: { width: number; height: number }[] } | string> = {
  [PDF]: { pages: page(1544, 993) },
  [BEAMER]: { pages: page(1024, 768) },
  [NOTES]: { pages: page(595, 842, 12) },
  [LOCKED]: "encrypted",
};

const lecture = (id: string, folder: string): Lecture =>
  ({
    id,
    title: `COMP10002 Lecture ${id}`,
    date: "2024-08-21",
    intro_secs: 14,
    video_path: `${folder}/source1.mp4`,
    video2_path: null,
    transcript_path: null,
    folder_rel: folder,
  }) as Lecture;

const dom = parseHTML("<!doctype html><html><body></body></html>");
const noopObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const calls: { cmd: string; args: Record<string, unknown> }[] = [];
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
  KeyboardEvent: dom.window.Event,
  MouseEvent: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: noopObserver,
  IntersectionObserver: noopObserver,
  ResizeObserver: noopObserver,
  getComputedStyle: () => ({ getPropertyValue: () => "", overflowY: "visible" }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number,
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

/** Rust as far as a figure reaches: `pdf_open` by path; nothing else answers. */
function tauri(cmd: string, args: Record<string, unknown> = {}): Promise<unknown> {
  calls.push({ cmd, args });
  if (cmd === "pdf_open") {
    const pdf = PDFS[String(args.path)] ?? "not-found";
    return typeof pdf === "string" ? Promise.reject(pdf) : Promise.resolve(pdf);
  }
  if (cmd === "pdf_close") return Promise.resolve(null);
  return new Promise(() => {});
}

let CompactMd: typeof import("@/components/markdown/MdComponents").CompactMd;
let TooltipProvider: typeof import("@/components/ui/tooltip").TooltipProvider;
let createRoot: typeof import("react-dom/client").createRoot;
let slides: typeof import("@/components/markdown/course/slidePages");
let picture: typeof import("@/components/markdown/course/slidePicture");
let recording: typeof import("@/components/markdown/course/useRecording");
const spies: { mockRestore(): void }[] = [];
let opened: ReturnType<typeof spyOn>;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  Object.assign(dom.window, {
    getComputedStyle: globals.getComputedStyle,
    matchMedia: globals.matchMedia,
    ResizeObserver: noopObserver,
    IntersectionObserver: noopObserver,
    requestAnimationFrame: globals.requestAnimationFrame,
    cancelAnimationFrame: globals.cancelAnimationFrame,
    devicePixelRatio: 2,
    getSelection: () => null,
    __TAURI_INTERNALS__: {
      invoke: tauri,
      transformCallback: () => 1,
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    },
  });
  // Spied as well as stubbed on `window`: another test file replaces the module for the run.
  const core = await import("@tauri-apps/api/core");
  spies.push(spyOn(core, "invoke").mockImplementation(tauri as typeof core.invoke));
  const moves = await import("@/lib/files/pathMoves");
  const openFile = await import("@/lib/files/openFile");
  spies.push(
    spyOn(db, "getLectureByFolder").mockImplementation(async (folder: string) =>
      folder === L14 ? lecture("14", L14) : folder === L15 ? lecture("15", L15) : null,
    ),
    spyOn(moves, "resolveMoved").mockImplementation(async (path: string) => (path === OLD ? PDF : null)),
  );
  opened = spyOn(openFile, "openCitation").mockImplementation(() => {});
  spies.push(opened);
  slides = await import("@/components/markdown/course/slidePages");
  picture = await import("@/components/markdown/course/slidePicture");
  recording = await import("@/components/markdown/course/useRecording");
  ({ CompactMd } = await import("@/components/markdown/MdComponents"));
  ({ TooltipProvider } = await import("@/components/ui/tooltip"));
  ({ createRoot } = await import("react-dom/client"));
});

afterEach(() => {
  slides.resetSlidePdfs();
  picture.resetSlidePictures();
  recording.resetRecordings();
  calls.length = 0;
  opened.mockClear();
});

afterAll(() => {
  for (const spy of spies) spy.mockRestore();
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const slide = (path: string, n: number, caption = "The partition loop") => `![${caption}](${path}#page=${n})`;
const clip = (folder: string, from: number, to: number) => `![A clip](${folder}#t=${from}-${to})`;

/** Mounts `text` as a reply and lets every PDF read settle. */
async function mount(text: string) {
  const host = document.body.appendChild(document.createElement("div"));
  const root: Root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><CompactMd text={text} /></TooltipProvider>));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  return {
    host,
    figures: () => [...host.querySelectorAll("figure[data-slide-figure]")] as HTMLElement[],
    async done() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const ratioOf = (figure: Element) => (figure.querySelector("[data-slide-page]") as HTMLElement).style.aspectRatio;

describe("a slide alone in its paragraph", () => {
  test("is a figure before its PDF is read: a 16:9 box, the caption row, nothing to click inside", () => {
    const html = renderToStaticMarkup(<TooltipProvider><CompactMd text={slide(PDF, 40)} /></TooltipProvider>);
    const doc = parseHTML(`<div>${html}</div>`).document;
    const figure = doc.querySelector("figure[data-slide-figure]")!;
    expect(figure).not.toBeNull();
    expect(figure.className).toContain("max-w-[571px]");
    expect(html).toMatch(/aspect-ratio:\s*1\.77/);
    // The caption, then the file and its page.
    expect(figure.querySelector("figcaption")!.textContent).toBe("The partition looplec05.pdf ·\u00a0p. 40");
    expect(figure.querySelector("figcaption .tabular-nums")!.textContent).toBe("p. 40");
    const link = figure.querySelector('[role="link"]')!;
    expect(link.getAttribute("aria-label")).toBe("The partition loop, lec05.pdf page 40: open beside the chat");
    expect(link.getAttribute("tabindex")).toBe("0");
    expect(figure.querySelector("button, a, [tabindex]:not([role=link])")).toBeNull();
    // No picture until it has been drawn.
    expect(figure.querySelector("img")).toBeNull();
    expect(figure.getAttribute("data-md")).toBe(slide(PDF, 40));
  });

  test("with no caption, the file's title stands in its place", () => {
    const html = renderToStaticMarkup(<TooltipProvider><CompactMd text={slide(PDF, 40, "")} /></TooltipProvider>);
    const doc = parseHTML(`<div>${html}</div>`).document;
    expect(doc.querySelector("figcaption")!.textContent).toBe("lec05.pdfp. 40");
    expect(doc.querySelector('[role="link"]')!.getAttribute("aria-label")).toBe("lec05.pdf page 40: open beside the chat");
  });

  test("inside a sentence it stays a chip", () => {
    const html = renderToStaticMarkup(<TooltipProvider><CompactMd text={`See ${slide(PDF, 40)} for the loop.`} /></TooltipProvider>);
    expect(html).not.toContain("data-slide-figure");
    expect(html).toContain(`data-path="${PDF}#page=40"`);
  });
});

describe("the page box takes the page's shape once the PDF is read", () => {
  test("the deck's own shape, 4:3 for a beamer slide, and a portrait page held at 4:3", async () => {
    // One reply per slide: a reply shows one (`course/cap.ts`).
    const ratios: string[] = [];
    for (const text of [slide(PDF, 40), slide(BEAMER, 3), slide(NOTES, 2)]) {
      const r = await mount(text);
      try {
        ratios.push(...r.figures().map(ratioOf).map((v) => Number(v).toFixed(3)));
      } finally {
        await r.done();
      }
    }
    expect(ratios).toEqual([(1544 / 993).toFixed(3), (4 / 3).toFixed(3), (4 / 3).toFixed(3)]);
    expect(calls.filter((c) => c.cmd === "pdf_open").map((c) => c.args.path)).toEqual([PDF, BEAMER, NOTES]);
  });

  test("a figure drawn again has its shape on its first render", async () => {
    const first = await mount(slide(BEAMER, 3));
    await first.done();
    const html = renderToStaticMarkup(<TooltipProvider><CompactMd text={slide(BEAMER, 3)} /></TooltipProvider>);
    expect(html).toMatch(/aspect-ratio:\s*1\.33/);
  });

  test("a path the library move changed opens where the move put it", async () => {
    const r = await mount(slide(OLD, 40));
    try {
      expect(r.figures()).toHaveLength(1);
      expect(Number(ratioOf(r.figures()[0])).toFixed(3)).toBe((1544 / 993).toFixed(3));
    } finally {
      await r.done();
    }
  });
});

describe("a slide that can't be shown draws its chip", () => {
  for (const [what, text, path] of [
    ["a file that can't be found", slide(GONE, 1), GONE],
    ["a page past the end", slide(NOTES, 13), NOTES],
    ["a PDF that can't be opened", slide(LOCKED, 1), LOCKED],
  ] as const) {
    test(what, async () => {
      const r = await mount(text);
      try {
        expect(r.figures()).toHaveLength(0);
        expect(r.host.querySelector(`[data-path="${path}#page=${text.match(/page=(\d+)/)![1]}"]`)).not.toBeNull();
      } finally {
        await r.done();
      }
    });
  }
});

describe("a slide followed by clips", () => {
  test("is one block, and the slide keeps the size it has alone", async () => {
    await act(async () => {
      recording.recordingRow(L14);
      recording.recordingRow(L15);
      await new Promise((r) => setTimeout(r, 0));
    });
    const alone = await mount(slide(PDF, 40));
    const aloneFigure = alone.figures()[0].outerHTML;
    await alone.done();
    const r = await mount([slide(PDF, 40), clip(L14, 2601, 2770), clip(L15, 1484, 1546)].join("\n"));
    try {
      const block = r.host.querySelector("div.md-compact")!;
      // One paragraph became one block: the slide, then the clips (their
      // figures, or one set of them), nothing between.
      const [first, ...rest] = [...block.children];
      expect(first.matches("figure[data-slide-figure]")).toBe(true);
      expect(rest.length).toBeGreaterThan(0);
      expect(rest.every((el) => el.matches("figure[data-clip-figure], [data-clip-set]"))).toBe(true);
      expect(r.figures()[0].outerHTML).toBe(aloneFigure);
    } finally {
      await r.done();
    }
  });
});

describe("opening", () => {
  test("a click opens the PDF beside the chat at the page, ⌘-click in a tab, Enter too", async () => {
    const r = await mount(slide(PDF, 40));
    try {
      const link = r.host.querySelector('[role="link"]') as HTMLElement;
      const click = (meta: boolean) => {
        const e = Object.assign(new dom.window.Event("click", { bubbles: true }), { metaKey: meta, ctrlKey: false });
        link.dispatchEvent(e);
      };
      await act(async () => click(false));
      await act(async () => click(true));
      const enter = Object.assign(new dom.window.Event("keydown", { bubbles: true }), { key: "Enter", metaKey: false, ctrlKey: false });
      await act(async () => link.dispatchEvent(enter));
      expect(opened.mock.calls).toEqual([
        [{ path: PDF, page: 40 }, false],
        [{ path: PDF, page: 40 }, true],
        [{ path: PDF, page: 40 }, false],
      ]);
    } finally {
      await r.done();
    }
  });
});

describe("the picture's size", () => {
  test("the box's widest at the pixel ratio: a 16:9 page fills the clip frame's box", () => {
    expect(picture.boxRatio(undefined)).toBeCloseTo(16 / 9);
    expect(picture.slideRaster({ width: 1600, height: 900 }, 2)).toEqual({ width: 1138, height: 640 });
    expect(picture.slideRaster({ width: 1024, height: 768 }, 2)).toEqual({ width: 1138, height: 854 });
    // A portrait page as tall as the 4:3 box, centred in it.
    expect(picture.slideRaster({ width: 595, height: 842 }, 2)).toEqual({ width: 603, height: 854 });
    expect(picture.slideRaster({ width: 1544, height: 993 }, 1)).toEqual({ width: 569, height: 366 });
  });
});
