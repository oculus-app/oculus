import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { restoreGlobals } from "../restoreGlobals";

// A search hit's passage on the scrub bar: a brand capsule behind the track,
// placed in percent of the track.

const dom = parseHTML("<!doctype html><html><body></body></html>");
const globals = { window: dom.window, document: dom.document };
const previous = Object.getOwnPropertyDescriptors(globalThis);
let SeekBar: typeof import("@/components/media/player/SeekBar").SeekBar;
let markedSpan: typeof import("@/components/media/player/SeekBar").markedSpan;

beforeAll(async () => {
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  ({ SeekBar, markedSpan } = await import("@/components/media/player/SeekBar"));
});

afterAll(() => restoreGlobals(globals, previous));

describe("where a marked passage sits", () => {
  test("in percent of the track", () => {
    expect(markedSpan({ from: 25, to: 50 }, 100)).toEqual({ left: 25, width: 25 });
  });

  test("clipped to the track at both ends", () => {
    expect(markedSpan({ from: -5, to: 10 }, 100)).toEqual({ left: 0, width: 10 });
    expect(markedSpan({ from: 90, to: 140 }, 100)).toEqual({ left: 90, width: 10 });
  });

  test("nothing past the end, before the length is known, or backwards", () => {
    expect(markedSpan({ from: 100, to: 120 }, 100)).toBeNull();
    expect(markedSpan({ from: 5, to: 10 }, 0)).toBeNull();
    expect(markedSpan({ from: 30, to: 20 }, 100)).toEqual({ left: 30, width: 0 });
  });
});

describe("the capsule", () => {
  const render = (marked: { from: number; to: number } | null) =>
    renderToStaticMarkup(
      <SeekBar value={0} max={100} previewSrc={null} chapters={[]} endAt={null} marked={marked} onSeek={() => {}} />,
    );

  test("is drawn in the brand colour with a dark edge, before the track", () => {
    const html = render({ from: 20, to: 40 });
    const capsule = html.indexOf("bg-brand shadow-[0_0_0_1px");
    expect(capsule).toBeGreaterThan(-1);
    expect(html).toContain("left:20%;width:20%");
    expect(capsule).toBeLessThan(html.indexOf("overflow-hidden rounded-full"));
    expect(html).not.toContain("bg-white/70");
  });

  test("is absent with no mark", () => {
    expect(render(null)).not.toContain("shadow-[0_0_0_1px");
  });
});
