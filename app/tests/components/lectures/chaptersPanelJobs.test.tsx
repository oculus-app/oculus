import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChaptersPanelProps } from "@/components/lectures/ChaptersPanel";
import { restoreGlobals } from "../restoreGlobals";

// The lecture jobs' lines under the chapters: a failed cut at slide changes
// shows as the end job's failure does, with a Retry for that lecture.

// The player's modules listen on `window` and `document` as they load;
// nothing here fires.
const dom = parseHTML("<!doctype html><html><body></body></html>");
const globals = { window: dom.window, document: dom.document };
const previous = Object.getOwnPropertyDescriptors(globalThis);
let ChaptersPanel: typeof import("@/components/lectures/ChaptersPanel").ChaptersPanel;

beforeAll(async () => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  ({ ChaptersPanel } = await import("@/components/lectures/ChaptersPanel"));
});

afterAll(() => restoreGlobals(globals, previous));

const noop = () => {};
const base: ChaptersPanelProps = {
  chapters: [],
  activeIdx: -1,
  atRef: { current: 0 },
  duration: 600,
  loaded: true,
  status: "none",
  error: null,
  since: null,
  progress: null,
  busy: false,
  downloaded: true,
  onSeek: noop,
  onFind: noop,
  endError: null,
  onRetryEnd: noop,
  cutError: null,
  cutRunning: false,
  onRetryCut: noop,
};

const render = (props: Partial<ChaptersPanelProps>) =>
  renderToStaticMarkup(<ChaptersPanel {...base} {...props} />);

describe("the chapters tab's cut line", () => {
  test("a failed cut shows its error in the end job's style, with Retry", () => {
    const html = render({ cutError: "ffmpeg exited with 1" });
    expect(html).toContain("Couldn&#x27;t cut this lecture at its slide changes — ffmpeg exited with 1");
    expect(html).toContain("text-destructive");
    expect(html).toContain(">Retry<");
  });

  test("an empty error still says the cut failed", () => {
    expect(render({ cutError: "" })).toContain("slide changes — the cut failed");
  });

  test("the end job's failure and the cut's sit together", () => {
    const html = render({ endError: "no sign-off", cutError: "boom" });
    expect(html).toContain("where this lecture ends — no sign-off");
    expect(html).toContain("slide changes — boom");
    expect(html.match(/>Retry</g)?.length).toBe(2);
  });

  test("a running cut is one quiet line; ready or never tried shows nothing", () => {
    expect(render({ cutRunning: true })).toContain("Cutting at slide changes");
    const idle = render({});
    expect(idle).not.toContain("slide changes");
    expect(idle).not.toContain(">Retry<");
  });
});

describe("the chapters tab before its status is read", () => {
  test("offers nothing, so an unread status never flashes Find chapters", () => {
    const html = render({ loaded: false });
    expect(html).not.toContain("Find chapters");
    expect(html).not.toContain("Download it first");
    expect(render({})).toContain("Find chapters");
  });
});
