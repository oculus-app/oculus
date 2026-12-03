import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { fileKindOf, leavesOculus } from "@/lib/files/kinds";
import { previewViewer } from "@/lib/files/preview";

// Notebooks, archives and e-books: which viewer each extension gets, a
// notebook's HTML output through the allow-list, and the e-book's frame,
// the one that may share the app's origin because it runs no script.

let answer: (command: string, args: Record<string, unknown>) => Promise<unknown> = async () => null;
mock.module("@tauri-apps/api/core", () => ({
  invoke: (command: string, args: Record<string, unknown>) => answer(command, args),
  Channel: class {
    onmessage: ((message: unknown) => void) | null = null;
  },
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));
mock.module("@/hooks/backend/useDataDir", () => ({ useDataDir: () => "/data", loadDataDir: async () => "/data" }));

const dom = parseHTML("<!doctype html><html><head></head><body></body></html>");
class Observer {
  observe() {}
  disconnect() {}
  unobserve() {}
}
const globals = {
  window: dom.window,
  document: dom.document,
  navigator: { platform: "MacIntel", userAgent: "test" },
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Text: dom.window.Text,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  DOMParser: dom.window.DOMParser,
  MutationObserver: Observer,
  ResizeObserver: Observer,
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
  requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

beforeAll(() => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
});

afterAll(() => {
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

async function mount(node: React.ReactNode): Promise<{ el: HTMLElement; root: Root }> {
  const { createRoot } = await import("react-dom/client");
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  await act(async () => {
    root.render(node);
  });
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return { el, root };
}

describe("each extension resolves to its viewer", () => {
  test("notebooks, archives and e-books open in Oculus; 7z, rar and jar don't", () => {
    const cases: [string, string][] = [
      ["lab4.ipynb", "jupyter"],
      ["lab2-starter.zip", "archive"],
      ["LAB.ZIP", "archive"],
      ["data.tar", "archive"],
      ["data.tar.gz", "archive"],
      ["data.tgz", "archive"],
      ["log.csv.gz", "archive"],
      ["reader.epub", "ebook"],
      ["old.7z", "none"],
      ["old.rar", "none"],
      ["tool.jar", "none"],
    ];
    for (const [name, viewer] of cases) expect([name, previewViewer(name)]).toEqual([name, viewer]);
    for (const name of ["lab4.ipynb", "a.zip", "a.tgz", "reader.epub"]) expect([name, leavesOculus(name)]).toEqual([name, false]);
    expect(leavesOculus("old.7z")).toBe(true);
    // A notebook is still text for `oculus read` and a skill's folder.
    expect(fileKindOf("lab4.ipynb").source).toBe(true);
    expect(previewViewer("lab4.ipynb", "skill")).toBe("code");
  });
});

describe("a notebook's HTML output", () => {
  test("keeps a pandas table and loses scripts, handlers and pictures", async () => {
    const { CellOutput } = await import("@/components/files/jupyter/CellOutput");
    const html =
      '<div><style scoped>.dataframe tbody tr th { vertical-align: top; }</style><script>alert(1)</script>' +
      '<img src="x" onerror="alert(2)"><table border="1" class="dataframe" onclick="alert(3)"><thead><tr style="text-align: right;"><th></th><th>area_m2</th></tr></thead>' +
      '<tbody><tr><th>0</th><td>112.4</td></tr></tbody></table><a href="javascript:alert(4)">x</a></div>';
    const { el, root } = await mount(<CellOutput output={{ type: "html", html, plain: "   area_m2\n0  112.4" }} />);
    const out = el.innerHTML;
    expect(out).not.toContain("<script");
    expect(out).not.toContain("alert");
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<style");
    for (const tag of ["table", "thead", "tbody", "tr", "th", "td"]) expect([tag, el.querySelector(`.nb-html ${tag}`) != null]).toEqual([tag, true]);
    expect(el.querySelector(".nb-html td")?.textContent).toBe("112.4");
    act(() => root.unmount());
  });

  test("one that sanitises to nothing shows its plain text", async () => {
    const { CellOutput } = await import("@/components/files/jupyter/CellOutput");
    const { el, root } = await mount(
      <CellOutput output={{ type: "html", html: '<div id="plot"></div><script>Plotly.newPlot("plot")</script>', plain: "<Figure size 640x480>" }} />,
    );
    expect(el.querySelector(".nb-html")).toBeNull();
    expect(el.textContent).toContain("<Figure size 640x480>");
    act(() => root.unmount());
  });
});

describe("an e-book's chapter frame", () => {
  test("shares the app's origin to be measured, and never runs a script", async () => {
    answer = async (command) => {
      if (command === "epub_open") {
        return {
          title: "Models of Computation",
          author: "A. Lecturer",
          chapters: [
            { id: "ch01", title: "Strings and languages", path: "OEBPS/ch01.xhtml" },
            { id: "ch02", title: "Regular languages", path: "OEBPS/ch02.xhtml" },
          ],
          drm: false,
          notes: [],
        };
      }
      if (command === "epub_chapter") return { html: "<!DOCTYPE html><html><head></head><body><h1>1 · Strings</h1></body></html>", title: "Strings and languages", notice: null };
      return null;
    };
    const { EbookFileViewer } = await import("@/components/files/ebook/EbookFileViewer");
    const { el, root } = await mount(<EbookFileViewer path="courses/X/reader.epub" name="reader.epub" />);
    const frame = el.querySelector("iframe");
    expect(frame).not.toBeNull();
    expect(frame!.getAttribute("sandbox")).toBe("allow-same-origin");
    expect(frame!.getAttribute("sandbox")).not.toContain("allow-scripts");
    const doc = frame!.getAttribute("srcdoc") ?? frame!.getAttribute("srcDoc") ?? "";
    expect(doc).toContain("Content-Security-Policy");
    expect(doc).toContain("1 · Strings");
    // The chapter menu and the next chapter at the end.
    expect(el.textContent).toContain("1 · Strings and languages");
    expect(el.textContent).toContain("2 · Regular languages");
    act(() => root.unmount());
  });

  test("a book with DRM is the no-viewer page, saying so", async () => {
    answer = async (command) => {
      if (command === "epub_open") return { title: "Locked", author: null, chapters: [], drm: true, notes: [] };
      if (command === "file_view") return { size: 1024, modified: null, face: { type: "none" } };
      return null;
    };
    const { EbookFileViewer } = await import("@/components/files/ebook/EbookFileViewer");
    const { el, root } = await mount(<EbookFileViewer path="courses/X/locked.epub" name="locked.epub" />);
    expect(el.querySelector("iframe")).toBeNull();
    expect(el.textContent).toContain("This book is protected by DRM, so Oculus can't read it.");
    act(() => root.unmount());
  });
});
