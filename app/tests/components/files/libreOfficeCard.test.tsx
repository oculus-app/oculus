import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { parseHTML } from "linkedom";
import { act } from "react";
import type { Root } from "react-dom/client";
import * as tauriEvent from "@tauri-apps/api/event";

// The viewer's "needs LibreOffice" card (DocPdfGate + LibreOfficeCard) and
// the Settings → Parsing row, on one store and a stubbed Rust.

type Args = Record<string, unknown>;
type Answer = (command: string, args: Args) => Promise<unknown>;
const calls: string[] = [];
let answer: Answer = async () => null;
mock.module("@tauri-apps/api/core", () => ({
  invoke: (command: string, args: Args) => {
    calls.push(command);
    return answer(command, args ?? {});
  },
  Channel: class {
    onmessage: ((message: unknown) => void) | null = null;
  },
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));
/** Every `libreoffice-progress` listener a mounted component holds. */
const listeners = new Set<(e: { payload: unknown }) => void>();
mock.module("@tauri-apps/api/event", () => ({
  ...tauriEvent,
  listen: async (name: string, handler: (e: { payload: unknown }) => void) => {
    if (name !== "libreoffice-progress") return () => {};
    listeners.add(handler);
    return () => listeners.delete(handler);
  },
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
let DocPdfGate: typeof import("@/components/files/pdf/DocPdfGate").DocPdfGate;
let OfficeRow: typeof import("@/components/settings/library/parser/OfficeRow").OfficeRow;
let store: typeof import("@/lib/office/libreOffice").useLibreOfficeStore;

beforeAll(async () => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ DocPdfGate } = await import("@/components/files/pdf/DocPdfGate"));
  ({ OfficeRow } = await import("@/components/settings/library/parser/OfficeRow"));
  ({ useLibreOfficeStore: store } = await import("@/lib/office/libreOffice"));
});

afterAll(() => {
  answer = async () => {
    throw new Error("Tauri is not available");
  };
  for (const key of Object.keys(globals)) {
    const descriptor = previous[key as keyof typeof globalThis];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const BYTES = 299_927_705;
const MIB = 1024 * 1024;
type Status = import("@/lib/office/libreOffice").LibreOfficeStatus;
const missing: Status = { found: false, path: null, version: null, managed: false, downloading: null, downloadBytes: BYTES };
const managed: Status = {
  found: true,
  path: "/state/bin/libreoffice/LibreOffice.app/Contents/MacOS/soffice",
  version: "26.8.3.2",
  managed: true,
  downloading: null,
  downloadBytes: BYTES,
};
const installed: Status = { ...managed, path: "/Applications/LibreOffice.app/Contents/MacOS/soffice", managed: false };

beforeEach(() => {
  calls.length = 0;
  store.setState({ status: null, live: null, failed: null, problem: null, cancelling: false, removing: false });
});

const flush = () =>
  act(async () => {
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function mount(node: React.ReactNode): Promise<{ el: HTMLElement; root: Root }> {
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  await act(async () => {
    root.render(node);
  });
  await flush();
  return { el, root };
}

const buttons = (el: HTMLElement) => [...el.querySelectorAll("button")].map((b) => b.textContent?.trim());
const click = (el: HTMLElement, label: string) =>
  act(async () => {
    const button = [...el.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label));
    if (!button) throw new Error(`no button ${label} in ${buttons(el).join(", ")}`);
    button.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });
const emit = (payload: unknown) =>
  act(async () => {
    for (const listener of listeners) listener({ payload });
  });

/** A promise the test settles. */
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const DOCX = "courses/COMP30026/Week 5/lab-3-report.docx";

describe("the viewer's card", () => {
  test("offers the download with its size and the Mac's app, then converts with no click", async () => {
    let status = missing;
    const download = pending<Status>();
    const conversion = pending<unknown>();
    answer = async (command, args) => {
      if (command === "libreoffice_status") return status;
      if (command === "default_app") return { name: "Pages" };
      if (command === "libreoffice_download") return download.promise;
      if (command === "file_view") {
        if (!status.found) throw "no-libreoffice";
        (args.converting as { onmessage: (m: string) => void }).onmessage("converting");
        return conversion.promise;
      }
      throw new Error(`unexpected ${command}`);
    };
    const { el, root } = await mount(<DocPdfGate path={DOCX}>{(pdf) => <p>drawn {pdf}</p>}</DocPdfGate>);

    expect(el.textContent).toContain("lab-3-report.docx");
    expect(el.textContent).toContain("Needs LibreOffice to show Office documents");
    expect(buttons(el)).toEqual(["Download LibreOffice286.0 MB", "Open in Pages"]);

    await click(el, "Download LibreOffice");
    await emit({ phase: "downloading", received: 117 * MIB, total: BYTES });
    expect(el.textContent).toContain("Downloading LibreOffice");
    expect(el.textContent).toContain("117 of 286 MB");
    expect(buttons(el)).toEqual(["Cancel", "Open in Pages"]);

    await emit({ phase: "installing", received: BYTES, total: BYTES });
    expect(el.textContent).toContain("Installing…");

    status = managed;
    await act(async () => download.resolve(managed));
    await flush();
    expect(el.textContent).toContain("Converting to PDF…");

    await act(async () => conversion.resolve({ size: 1, modified: null, face: { type: "pdf", path: `${DOCX}.pdf` } }));
    await flush();
    expect(el.textContent).toBe(`drawn ${DOCX}.pdf`);
    expect(calls.filter((c) => c === "file_view")).toHaveLength(2);
    act(() => root.unmount());
  });

  test("two cards share one download and both continue when it lands", async () => {
    let status = missing;
    const download = pending<Status>();
    answer = async (command) => {
      if (command === "libreoffice_status") return status;
      if (command === "default_app") return null;
      if (command === "libreoffice_download") return download.promise;
      if (command === "file_view") {
        if (!status.found) throw "no-libreoffice";
        return { size: 1, modified: null, face: { type: "pdf", path: "x.pdf" } };
      }
      throw new Error(`unexpected ${command}`);
    };
    const a = await mount(<DocPdfGate path="a.docx">{() => <p>a drawn</p>}</DocPdfGate>);
    const b = await mount(<DocPdfGate path="b.pptx">{() => <p>b drawn</p>}</DocPdfGate>);
    await click(a.el, "Download LibreOffice");
    expect(buttons(b.el)).toEqual(["Cancel", "Open outside Oculus"]);
    await click(b.el, "Cancel");
    expect(calls.filter((c) => c === "libreoffice_download")).toHaveLength(1);

    status = managed;
    await act(async () => download.resolve(managed));
    await flush();
    expect(a.el.textContent).toBe("a drawn");
    expect(b.el.textContent).toBe("b drawn");
    act(() => a.root.unmount());
    act(() => b.root.unmount());
  });

  test("a failed download says why with Try again; a cancel goes back to the card silently", async () => {
    let download = pending<Status>();
    answer = async (command) => {
      if (command === "libreoffice_status") return missing;
      if (command === "default_app") return { name: "Pages" };
      if (command === "libreoffice_download") return download.promise;
      if (command === "libreoffice_cancel") return true;
      if (command === "file_view") throw "no-libreoffice";
      throw new Error(`unexpected ${command}`);
    };
    const { el, root } = await mount(<DocPdfGate path={DOCX}>{() => null}</DocPdfGate>);
    await click(el, "Download LibreOffice");
    await act(async () => download.reject("the download's size was wrong"));
    await flush();
    expect(el.querySelector('[role="alert"]')?.textContent).toBe("the download's size was wrong");
    expect(buttons(el)).toEqual(["Try again", "Open in Pages"]);

    download = pending<Status>();
    await click(el, "Try again");
    expect(el.querySelector('[role="alert"]')).toBeNull();
    await click(el, "Cancel");
    await act(async () => download.reject("cancelled"));
    await flush();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(buttons(el)).toEqual(["Download LibreOffice286.0 MB", "Open in Pages"]);
    act(() => root.unmount());
  });

  test("where Oculus downloads none, it links out and converts again on request", async () => {
    answer = async (command) => {
      if (command === "libreoffice_status") return { ...missing, downloadBytes: null };
      if (command === "default_app") return null;
      if (command === "file_view") throw "no-libreoffice";
      throw new Error(`unexpected ${command}`);
    };
    const { el, root } = await mount(<DocPdfGate path={DOCX}>{() => null}</DocPdfGate>);
    expect(el.textContent).toContain("Install LibreOffice to show Office documents");
    expect(buttons(el)).toEqual(["Get LibreOffice", "Convert again", "Open outside Oculus"]);
    await click(el, "Convert again");
    await flush();
    expect(calls.filter((c) => c === "file_view")).toHaveLength(2);
    act(() => root.unmount());
  });

  test("a file LibreOffice couldn't convert keeps its notice with Convert again", async () => {
    answer = async (command) => {
      if (command === "file_view") throw "office-conversion";
      throw new Error(`unexpected ${command}`);
    };
    const { el, root } = await mount(<DocPdfGate path={DOCX}>{() => null}</DocPdfGate>);
    expect(el.textContent).toContain("This file couldn't be converted to PDF");
    expect(buttons(el)).toEqual(["Convert again"]);
    expect(calls).toEqual(["file_view"]);
    act(() => root.unmount());
  });
});

describe("Settings → Parsing's Office documents row", () => {
  const row = async (status: Status) => {
    answer = async (command) => {
      if (command === "libreoffice_status") return status;
      throw new Error(`unexpected ${command}`);
    };
    return mount(<OfficeRow />);
  };

  test("not installed offers the download with its size", async () => {
    const { el, root } = await row(missing);
    expect(el.textContent).toContain("Not installed");
    expect(buttons(el)).toEqual(["Download286.0 MB"]);
    expect(calls).toEqual(["libreoffice_status"]);
    act(() => root.unmount());
  });

  test("found shows its version and where", async () => {
    const { el, root } = await row(installed);
    expect(el.textContent).toContain("LibreOffice 26.8.3");
    expect(el.textContent).toContain("/Applications");
    expect(buttons(el)).toEqual([]);
    act(() => root.unmount());
  });

  test("managed by Oculus offers Remove", async () => {
    const { el, root } = await row(managed);
    expect(el.textContent).toContain("LibreOffice 26.8.3 · managed by Oculus");
    answer = async () => missing;
    await click(el, "Remove");
    await flush();
    expect(calls).toEqual(["libreoffice_status", "libreoffice_remove"]);
    expect(el.textContent).toContain("Not installed");
    act(() => root.unmount());
  });

  test("downloading shows the count, the bar and Cancel", async () => {
    const { el, root } = await row({ ...missing, downloading: { phase: "downloading", received: 117 * MIB, total: BYTES } });
    expect(el.textContent).toContain("117 of 286 MB");
    expect(buttons(el)).toEqual(["Cancel"]);
    expect(el.querySelector('[data-slot="progress"]')).not.toBeNull();
    await emit({ phase: "downloading", received: 200 * MIB, total: BYTES });
    expect(el.textContent).toContain("200 of 286 MB");
    act(() => root.unmount());
  });
});
