import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { useParseStore } from "@/stores/sync/parseStore";

// The one LibreOffice store: the download shared by every caller, its
// progress, and what its arrival lifts.

type Answer = (command: string) => Promise<unknown>;
const calls: string[] = [];
let answer: Answer = async () => null;
mock.module("@tauri-apps/api/core", () => ({
  invoke: (command: string) => {
    calls.push(command);
    return answer(command);
  },
  Channel: class {
    onmessage: ((message: unknown) => void) | null = null;
  },
}));
afterAll(() => {
  // Module mocks outlive the file; later files get an invoke that fails as without Tauri.
  answer = async () => {
    throw new Error("Tauri is not available");
  };
});

const { progressText, useLibreOfficeStore, versionText, whereText } = await import("@/lib/office/libreOffice");
type Status = import("@/lib/office/libreOffice").LibreOfficeStatus;

const BYTES = 299_927_705;
const missing: Status = { found: false, path: null, version: null, managed: false, downloading: null, downloadBytes: BYTES };
const managed: Status = {
  found: true,
  path: "/state/bin/libreoffice/LibreOffice.app/Contents/MacOS/soffice",
  version: "26.8.3.2",
  managed: true,
  downloading: null,
  downloadBytes: BYTES,
};

/** A `libreoffice_download` that settles when the test says. */
function pending() {
  let resolve!: (s: Status) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<Status>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  calls.length = 0;
  useLibreOfficeStore.setState({ status: missing, live: null, failed: null, problem: null, cancelling: false, removing: false });
  useParseStore.setState({ statuses: {}, jobs: {}, failures: {}, latch: null });
});

describe("the download", () => {
  test("a second start joins the first, and both learn the end", async () => {
    const run = pending();
    answer = async (command) => (command === "libreoffice_download" ? run.promise : null);
    const first = useLibreOfficeStore.getState().download();
    const second = useLibreOfficeStore.getState().download();
    expect(second).toBe(first);
    expect(calls).toEqual(["libreoffice_download"]);
    expect(useLibreOfficeStore.getState().live).toEqual({ phase: "downloading", received: 0, total: BYTES });
    run.resolve(managed);
    await Promise.all([first, second]);
    expect(useLibreOfficeStore.getState().live).toBeNull();
    expect(useLibreOfficeStore.getState().status).toEqual(managed);
  });

  test("progress events move the bar, installing included", async () => {
    const run = pending();
    answer = async () => run.promise;
    const done = useLibreOfficeStore.getState().download();
    const { progressed } = useLibreOfficeStore.getState();
    progressed({ phase: "downloading", received: 117 * 1024 * 1024, total: BYTES });
    expect(progressText(useLibreOfficeStore.getState().live!)).toBe("117 of 286 MB");
    progressed({ phase: "installing", received: BYTES, total: BYTES });
    expect(useLibreOfficeStore.getState().live?.phase).toBe("installing");
    // The call's own answer ends it, not the event.
    progressed({ phase: "complete", received: BYTES, total: BYTES });
    expect(useLibreOfficeStore.getState().live).not.toBeNull();
    run.resolve(managed);
    await done;
    expect(useLibreOfficeStore.getState().live).toBeNull();
    // An event that lands after the answer draws nothing.
    progressed({ phase: "downloading", received: 5, total: BYTES });
    expect(useLibreOfficeStore.getState().live).toBeNull();
  });

  test("arriving lifts the files that failed for want of LibreOffice, and nothing else", async () => {
    const { update } = useParseStore.getState();
    const fail = (relative_path: string, kind: string) =>
      update({ relative_path, subject_id: 1, status: "error", error: "x", kind, retryable: false, latching: false });
    fail("a.docx", "no_libreoffice");
    fail("b.pdf", "document");
    fail("c.pptx", "no_libreoffice");
    answer = async () => managed;
    await useLibreOfficeStore.getState().download();
    expect(Object.keys(useParseStore.getState().failures)).toEqual(["b.pdf"]);
    // Nothing was parsed or queued behind the student's back.
    expect(calls).toEqual(["libreoffice_download"]);
  });

  test("a cancel goes back to the button silently; a failure keeps its sentence", async () => {
    let run = pending();
    answer = async (command) => (command === "libreoffice_cancel" ? true : run.promise);
    let done = useLibreOfficeStore.getState().download();
    await useLibreOfficeStore.getState().cancel();
    expect(useLibreOfficeStore.getState().cancelling).toBe(true);
    run.reject("cancelled");
    await done;
    expect(useLibreOfficeStore.getState()).toMatchObject({ live: null, failed: null, cancelling: false, status: missing });

    run = pending();
    done = useLibreOfficeStore.getState().download();
    run.reject("the download's SHA-256 did not match");
    await done;
    expect(useLibreOfficeStore.getState()).toMatchObject({ live: null, failed: "the download's SHA-256 did not match" });

    // Try again clears it.
    run = pending();
    done = useLibreOfficeStore.getState().download();
    expect(useLibreOfficeStore.getState().failed).toBeNull();
    run.resolve(managed);
    await done;
  });

  test("a download this page did not start is followed from the status and the events", async () => {
    answer = async () => ({ ...missing, downloading: { phase: "downloading", received: 10, total: BYTES } });
    await useLibreOfficeStore.getState().refresh();
    expect(useLibreOfficeStore.getState().live).toEqual({ phase: "downloading", received: 10, total: BYTES });
    useParseStore
      .getState()
      .update({ relative_path: "a.docx", subject_id: 1, status: "error", error: "x", kind: "no_libreoffice", retryable: false });

    answer = async () => managed;
    const { progressed } = useLibreOfficeStore.getState();
    progressed({ phase: "complete", received: BYTES, total: BYTES });
    // A second listener hearing the same end does nothing more.
    progressed({ phase: "complete", received: BYTES, total: BYTES });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual(["libreoffice_status", "libreoffice_status"]);
    expect(useLibreOfficeStore.getState().status).toEqual(managed);
    expect(useParseStore.getState().failures).toEqual({});
  });

  test("an error event from a download this page did not start is shown", () => {
    useLibreOfficeStore.setState({ live: { phase: "downloading", received: 1, total: BYTES } });
    useLibreOfficeStore.getState().progressed({ phase: "error", received: 1, total: BYTES, error: "the mirror refused" });
    expect(useLibreOfficeStore.getState()).toMatchObject({ live: null, failed: "the mirror refused" });
  });
});

describe("the status", () => {
  test("one call in flight is shared", async () => {
    answer = async () => missing;
    await Promise.all([useLibreOfficeStore.getState().refresh(), useLibreOfficeStore.getState().refresh()]);
    expect(calls).toEqual(["libreoffice_status"]);
  });

  test("Remove takes the status it answers", async () => {
    useLibreOfficeStore.setState({ status: managed });
    answer = async () => missing;
    await useLibreOfficeStore.getState().remove();
    expect(calls).toEqual(["libreoffice_remove"]);
    expect(useLibreOfficeStore.getState()).toMatchObject({ status: missing, removing: false });
  });

  test("version and place, short", () => {
    expect(versionText("26.8.3.2")).toBe("LibreOffice 26.8.3");
    expect(versionText(null)).toBe("LibreOffice");
    expect(whereText("/Applications/LibreOffice.app/Contents/MacOS/soffice")).toBe("/Applications");
    expect(whereText("/opt/homebrew/bin/soffice")).toBe("/opt/homebrew/bin");
    expect(whereText("C:\\Program Files\\LibreOffice\\program\\soffice.exe")).toBe("C:\\Program Files\\LibreOffice");
  });
});
