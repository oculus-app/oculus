import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import { FRAME_DOC, FRAME_READY, HOST_FILE } from "../../../../widget-kit/host";

const dom = parseHTML("<!doctype html><html><body></body></html>");
const globals = {
  window: dom.window,
  document: dom.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = Object.getOwnPropertyDescriptors(globalThis);

let SandboxFrame: typeof import("@/components/markdown/frame/SandboxFrame").SandboxFrame;
let createRoot: typeof import("react-dom/client").createRoot;

beforeAll(async () => {
  Object.assign(globalThis, globals);
  ({ SandboxFrame } = await import("@/components/markdown/frame/SandboxFrame"));
  ({ createRoot } = await import("react-dom/client"));
});

afterAll(() => {
  for (const key of Object.keys(globals)) {
    if (key in previous) Object.defineProperty(globalThis, key, previous[key]);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

let host: HTMLElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
});

function attachMockWindow(iframe: HTMLIFrameElement) {
  const posted: { message: unknown; targetOrigin: string }[] = [];
  const win = {
    postMessage: (message: unknown, targetOrigin: string) => {
      posted.push({ message, targetOrigin });
    },
  } as unknown as Window;
  Object.defineProperty(iframe, "contentWindow", { value: win, configurable: true });
  return { win, posted };
}

function dispatchMessage(init: { origin: string; source: unknown; data: unknown }) {
  const event = Object.assign(new dom.window.Event("message"), init);
  dom.window.dispatchEvent(event);
}

describe("SandboxFrame", () => {
  const KIT = "http://127.0.0.1:4321/widget-kit/";

  test("delivers doc once on FRAME_READY from an opaque-origin iframe", () => {
    host = dom.document.createElement("div");
    dom.document.body.appendChild(host);
    root = createRoot(host);
    const ref = createRef<HTMLIFrameElement>();

    act(() => {
      root!.render(<SandboxFrame doc="<p>hello</p>" kitBase={KIT} frameRef={ref} />);
    });

    const iframe = ref.current!;
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("src")).toBe(`${KIT}${HOST_FILE}`);

    const { win, posted } = attachMockWindow(iframe);
    const other = {} as Window;

    // Wrong origin, wrong source, or wrong message type must be ignored.
    dispatchMessage({ origin: "https://evil.example", source: win, data: { type: FRAME_READY } });
    dispatchMessage({ origin: "", source: win, data: { type: FRAME_READY } });
    dispatchMessage({ origin: "null", source: other, data: { type: FRAME_READY } });
    dispatchMessage({ origin: "null", source: win, data: { type: "other" } });
    expect(posted).toEqual([]);

    // Opaque origin ("null") from the frame itself delivers once.
    dispatchMessage({ origin: "null", source: win, data: { type: FRAME_READY } });
    expect(posted).toEqual([{ message: { type: FRAME_DOC, doc: "<p>hello</p>" }, targetOrigin: "*" }]);

    // Repeated ready or subsequent load after document.write does not re-deliver.
    dispatchMessage({ origin: "null", source: win, data: { type: FRAME_READY } });
    act(() => {
      iframe.dispatchEvent(new dom.window.Event("load"));
    });
    expect(posted).toHaveLength(1);
  });

  test("delivers doc via onLoad fallback if FRAME_READY was missed, and calls caller onLoad", () => {
    host = dom.document.createElement("div");
    dom.document.body.appendChild(host);
    root = createRoot(host);
    const ref = createRef<HTMLIFrameElement>();
    let callerLoads = 0;

    act(() => {
      root!.render(
        <SandboxFrame
          doc="<p>fallback</p>"
          kitBase={KIT}
          frameRef={ref}
          onLoad={() => {
            callerLoads++;
          }}
        />,
      );
    });

    const iframe = ref.current!;
    const { win, posted } = attachMockWindow(iframe);

    act(() => {
      iframe.dispatchEvent(new dom.window.Event("load"));
    });
    expect(callerLoads).toBe(1);
    expect(posted).toEqual([{ message: { type: FRAME_DOC, doc: "<p>fallback</p>" }, targetOrigin: "*" }]);

    // A late FRAME_READY or second load does not post a duplicate.
    dispatchMessage({ origin: "null", source: win, data: { type: FRAME_READY } });
    act(() => {
      iframe.dispatchEvent(new dom.window.Event("load"));
    });
    expect(callerLoads).toBe(2);
    expect(posted).toHaveLength(1);
  });

  test("resets delivery when doc changes", () => {
    host = dom.document.createElement("div");
    dom.document.body.appendChild(host);
    root = createRoot(host);
    const ref = createRef<HTMLIFrameElement>();

    act(() => {
      root!.render(<SandboxFrame doc="<p>first</p>" kitBase={KIT} frameRef={ref} />);
    });
    const first = attachMockWindow(ref.current!);
    dispatchMessage({ origin: "null", source: first.win, data: { type: FRAME_READY } });
    expect(first.posted).toEqual([{ message: { type: FRAME_DOC, doc: "<p>first</p>" }, targetOrigin: "*" }]);

    act(() => {
      root!.render(<SandboxFrame doc="<p>second</p>" kitBase={KIT} frameRef={ref} />);
    });
    const second = attachMockWindow(ref.current!);
    dispatchMessage({ origin: "null", source: second.win, data: { type: FRAME_READY } });
    expect(second.posted).toEqual([{ message: { type: FRAME_DOC, doc: "<p>second</p>" }, targetOrigin: "*" }]);
  });
});
