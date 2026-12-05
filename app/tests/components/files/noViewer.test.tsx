import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { KIND_IDS, kindById, leavesOculus } from "@/lib/files/kinds";
import { previewViewer } from "@/lib/files/preview";

// The no-viewer page, the ↗ marker, and the one way out between them.

type Answer = (command: string, args: Record<string, unknown>) => Promise<unknown>;
const calls: { command: string; args: Record<string, unknown> }[] = [];
let answer: Answer = async () => null;
mock.module("@tauri-apps/api/core", () => ({
  invoke: (command: string, args: Record<string, unknown>) => {
    calls.push({ command, args });
    return answer(command, args);
  },
  Channel: class {
    onmessage: ((message: unknown) => void) | null = null;
  },
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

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
  MouseEvent: dom.window.MouseEvent ?? dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let createRoot: typeof import("react-dom/client").createRoot;
let NoViewer: typeof import("@/components/files/preview/NoViewer").NoViewer;
let FilePreview: typeof import("@/components/files/preview/FilePreview").FilePreview;
let openOutsideLabel: typeof import("@/components/files/preview/OpenOutside").openOutsideLabel;

beforeAll(async () => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ NoViewer } = await import("@/components/files/preview/NoViewer"));
  ({ FilePreview } = await import("@/components/files/preview/FilePreview"));
  ({ openOutsideLabel } = await import("@/components/files/preview/OpenOutside"));
});

afterAll(() => {
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

beforeEach(() => {
  calls.length = 0;
});

/** Every extension of the kinds the table gives no viewer, and of the rest. */
const noViewer = KIND_IDS.filter((id) => kindById(id).viewer === null).flatMap((id) => kindById(id).extensions);
const withViewer = KIND_IDS.filter((id) => kindById(id).viewer !== null).flatMap((id) => kindById(id).extensions);

describe("a kind with no viewer", () => {
  test("there are some, and each opens on the no-viewer page", () => {
    expect(noViewer).toContain("key");
    expect(noViewer).toContain("7z");
    expect(noViewer).toContain("psd");
    for (const ext of noViewer) {
      const name = `file.${ext}`;
      expect([name, previewViewer(name)]).toEqual([name, "none"]);
      const drawn = FilePreview({ source: { kind: "library", path: `courses/X/${name}` }, name });
      expect([name, (drawn as { type: unknown }).type === NoViewer]).toEqual([name, true]);
    }
  });

  test("each carries the marker, in any case and by its path", () => {
    for (const ext of noViewer) expect([ext, leavesOculus(`courses/X/Week 5/file.${ext.toUpperCase()}`)]).toEqual([ext, true]);
  });

  test("a kind with a viewer, a drawing, an unknown extension and a folder carry none", () => {
    for (const ext of withViewer) expect([ext, leavesOculus(`file.${ext}`)]).toEqual([ext, false]);
    expect(leavesOculus("board.whiteboard")).toBe(false);
    expect(leavesOculus("model.blend")).toBe(false);
    expect(leavesOculus("Makefile")).toBe(false);
    expect(leavesOculus("courses/X/Week 5/")).toBe(false);
  });
});

/** Mounts `node`, lets its effects' invokes answer, and hands back the mount. */
async function mount(node: React.ReactNode): Promise<{ el: HTMLElement; root: Root }> {
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  await act(async () => {
    root.render(node);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { el, root };
}

const buttons = (el: HTMLElement) => [...el.querySelectorAll("button")].map((b) => b.textContent?.trim());

describe("the no-viewer page", () => {
  const PATH = "courses/COMP30026/Week 5/Week 5 slides.key";
  const answering = (app: { name: string } | null): Answer => async (command) => {
    if (command === "default_app") return app;
    if (command === "file_view") return { size: 4.2 * 1024 * 1024, modified: null, face: { type: "none" } };
    if (command === "open_outside") throw "not-found";
    throw new Error(`unexpected ${command}`);
  };

  test("names the app the system would use", async () => {
    answer = answering({ name: "Keynote" });
    const { el, root } = await mount(<NoViewer name="Week 5 slides.key" source={{ kind: "library", path: PATH }} />);
    expect(buttons(el)).toEqual(["Open in Keynote", "Show in Finder"]);
    expect(el.querySelector('button[title="Open in Keynote"]')).not.toBeNull();
    expect(el.textContent).toContain("Week 5 slides.key");
    expect(el.textContent).toContain("Keynote presentation · 4.2 MB");
    expect(calls.filter((c) => c.command === "default_app")).toEqual([{ command: "default_app", args: { relativePath: PATH } }]);
    act(() => root.unmount());
  });

  test("with no app registered, opens outside Oculus", async () => {
    answer = answering(null);
    const { el, root } = await mount(<NoViewer name="Week 5 slides.key" source={{ kind: "library", path: PATH }} />);
    expect(buttons(el)).toEqual(["Open outside Oculus", "Show in Finder"]);
    act(() => root.unmount());
  });

  test("a failed open is said under the buttons", async () => {
    answer = answering({ name: "Keynote" });
    const { el, root } = await mount(<NoViewer name="Week 5 slides.key" source={{ kind: "library", path: PATH }} />);
    const open = el.querySelector('button[title="Open in Keynote"]') as HTMLButtonElement;
    await act(async () => {
      open.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(calls.filter((c) => c.command === "open_outside")).toEqual([{ command: "open_outside", args: { relativePath: PATH } }]);
    expect(el.querySelector('[role="alert"]')?.textContent).toBe("It isn't on disk any more.");
    act(() => root.unmount());
  });

  test("a skill's file has no Open, and asks Rust nothing", async () => {
    answer = answering({ name: "Keynote" });
    const { el, root } = await mount(<NoViewer name="logo.psd" source={{ kind: "skill", path: "/skills/brand/logo.psd" }} />);
    expect(buttons(el)).toEqual(["Show in Finder"]);
    expect(el.textContent).toContain("Photoshop file");
    expect(calls).toEqual([]);
    act(() => root.unmount());
  });

  test("an archive's entry in the view cache has no Open, which Rust would refuse, and asks for no app", async () => {
    answer = answering({ name: "Photoshop" });
    const cached = ".oculus/view-cache/archives/0a1b-2c3d/art/poster.psd";
    const { el, root } = await mount(<NoViewer name="poster.psd" source={{ kind: "library", path: cached }} />);
    expect(buttons(el)).toEqual(["Show in Finder"]);
    expect(calls.map((c) => c.command)).toEqual(["file_view"]);
    act(() => root.unmount());
  });

  test("says why a file of a kind with a viewer can't be shown", async () => {
    answer = async (command) => (command === "file_view" ? { size: 2048, modified: null, face: { type: "none" } } : null);
    const reason = "This book is protected by DRM, so Oculus can't read it.";
    const { el, root } = await mount(<NoViewer name="reader.epub" source={{ kind: "library", path: "courses/X/reader.epub" }} reason={reason} />);
    expect(el.textContent).toContain(reason);
    expect(el.textContent).toContain("E-book");
    act(() => root.unmount());
  });

  test("the button's words, before and after Rust answers", () => {
    expect(openOutsideLabel(undefined)).toBe("Open outside Oculus");
    expect(openOutsideLabel(null)).toBe("Open outside Oculus");
    expect(openOutsideLabel({ name: "Microsoft PowerPoint" })).toBe("Open in Microsoft PowerPoint");
  });
});
