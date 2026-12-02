import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import { isMac } from "@/lib/platform";
import { fileKindOf, leavesOculus } from "@/lib/files/kinds";
import { previewViewer } from "@/lib/files/preview";

// Pictures, sound and web pages: which viewer each extension gets, and the
// page's frame, which must never share the app's origin.

mock.module("@tauri-apps/api/core", () => ({
  invoke: async () => null,
  Channel: class {
    onmessage: ((message: unknown) => void) | null = null;
  },
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));
mock.module("@/hooks/backend/useDataDir", () => ({ useDataDir: () => "/data", loadDataDir: async () => "/data" }));

const dom = parseHTML("<!doctype html><html><body></body></html>");
const globals = {
  window: dom.window,
  document: dom.document,
  navigator: { platform: "MacIntel", userAgent: "test" },
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Text: dom.window.Text,
  Event: dom.window.Event,
  MutationObserver: class {
    observe() {}
    disconnect() {}
  },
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

describe("each extension resolves to its viewer", () => {
  test("pictures, sounds and pages", () => {
    const cases: [string, string][] = [
      ["photo.jpg", "picture"],
      ["photo.JPEG", "picture"],
      ["shot.png", "picture"],
      ["anim.gif", "picture"],
      ["pic.webp", "picture"],
      ["pic.avif", "picture"],
      ["old.bmp", "picture"],
      ["dfa.svg", "picture"],
      ["talk.mp3", "audio"],
      ["talk.m4a", "audio"],
      ["talk.wav", "audio"],
      ["talk.aac", "audio"],
      ["talk.flac", "audio"],
      ["talk.ogg", "audio"],
      ["talk.opus", "audio"],
      ["page.html", "page"],
      ["page.htm", "page"],
    ];
    for (const [name, viewer] of cases) expect([name, previewViewer(name)]).toEqual([name, viewer]);
  });

  test("HEIC and TIFF draw where WebKit decodes them, macOS, and leave Oculus elsewhere", () => {
    for (const name of ["scan.heic", "scan.HEIF", "scan.tif", "scan.tiff"]) {
      expect([name, previewViewer(name)]).toEqual([name, isMac ? "picture" : "none"]);
      expect([name, leavesOculus(name)]).toEqual([name, !isMac]);
    }
  });

  test("a sound's Drive card shows its length; no sound leaves Oculus", () => {
    for (const ext of fileKindOf("a.mp3").extensions) {
      expect([ext, fileKindOf(`a.${ext}`).card]).toEqual([ext, "audio"]);
      expect([ext, leavesOculus(`a.${ext}`)]).toEqual([ext, false]);
    }
  });
});

describe("a web page's frame", () => {
  test("runs scripts with no origin of its own and reports its height", async () => {
    const { createRoot } = await import("react-dom/client");
    const { Page } = await import("@/components/files/preview/views");
    const el = document.body.appendChild(document.createElement("div"));
    const root = createRoot(el);
    const html = "<!doctype html><html><head><title>t</title></head><body><script>parent.postMessage(1,'*')</script></body></html>";
    await act(async () => {
      root.render(<Page path=".oculus/agents/outputs/sorting.html" html={html} name="sorting.html" />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const frame = el.querySelector("iframe");
    expect(frame).not.toBeNull();
    expect(frame!.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame!.getAttribute("sandbox")).not.toContain("allow-same-origin");
    // linkedom keeps React's attribute name as written.
    const doc = frame!.getAttribute("srcdoc") ?? frame!.getAttribute("srcDoc") ?? "";
    // The base is the file's folder; the page reports its height and does not scroll itself.
    expect(doc).toContain('<base href="asset://localhost/%2Fdata/.oculus/agents/outputs/">');
    expect(doc).toContain("oculus-embed-height");
    expect(doc).toContain("html,body{overflow:hidden!important}");
    // Nothing of the app's reaches the page: no IPC global, no app script.
    expect(doc).not.toContain("__TAURI");
    act(() => root.unmount());
  });
});
