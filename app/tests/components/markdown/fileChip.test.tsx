import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { renderToStaticMarkup } from "react-dom/server";
import { fullCitation } from "@/lib/citations";

const RECORDING = "courses/COMP10002/Course/Recordings/2026-08-04-quicksort";
const SLIDES = "courses/COMP10002/Course/Files/slides.pdf";
const NOTES = "courses/COMP10002/Course/Files/notes.md";

describe("FileChip location suffix", () => {
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  let FileChip: typeof import("@/components/markdown/FileChip").FileChip;
  let locationLabel: typeof import("@/components/markdown/FileChip").locationLabel;

  beforeAll(async () => {
    const dom = parseHTML("<html><body></body></html>");
    Object.assign(globalThis, {
      window: dom.window,
      document: dom.document,
      CustomEvent: dom.window.CustomEvent,
    });
    ({ FileChip, locationLabel } = await import("@/components/markdown/FileChip"));
  });

  afterAll(() => {
    for (const key of ["window", "document", "CustomEvent"]) {
      const descriptor = previous[key as keyof typeof globalThis];
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  test("locationLabel formats lecture moments and uses start only for ranges", () => {
    expect(locationLabel({ path: RECORDING, at: 1445 }, null)).toBe(" · 24:05");
    expect(locationLabel({ path: RECORDING, at: 1445, until: 1530 }, null)).toBe(" · 24:05");
    expect(locationLabel({ path: RECORDING, at: 0 }, null)).toBe(" · 0:00");
    expect(locationLabel({ path: RECORDING, at: 3665, until: 3720 }, null)).toBe(" · 1:01:05");
    expect(locationLabel({ path: RECORDING, at: -5 }, null)).toBe("");
    expect(locationLabel({ path: RECORDING, at: NaN }, null)).toBe("");
  });

  test("locationLabel keeps page and line-range suffixes", () => {
    expect(locationLabel({ path: SLIDES, page: 12 }, null)).toBe(" · p. 12");
    expect(locationLabel({ path: NOTES, line: { from: 97, to: 97 } }, null)).toBe(" · L97");
    expect(locationLabel({ path: NOTES, line: { from: 10, to: 20 } }, null)).toBe(" · L10–20");
    expect(locationLabel({ path: NOTES, line: { from: 10, to: 20 } }, 4)).toBe(" · p. 4");
    expect(locationLabel(undefined, null)).toBe("");
  });

  test("renders lecture time suffix with tabular-nums and preserves range in data-path", () => {
    const moment = fullCitation(`${RECORDING}#t=1445`)!;
    const momentHtml = renderToStaticMarkup(<FileChip path={moment.path} cite={moment} />);
    expect(momentHtml).toContain('<span class="tabular-nums"> · 24:05</span>');
    expect(momentHtml).toContain(`data-path="${RECORDING}#t=1445"`);

    const range = fullCitation(`${RECORDING}#t=1445-1530`)!;
    const rangeHtml = renderToStaticMarkup(<FileChip path={range.path} cite={range} />);
    expect(rangeHtml).toContain('<span class="tabular-nums"> · 24:05</span>');
    expect(rangeHtml).not.toContain("25:30");
    expect(rangeHtml).toContain(`data-path="${RECORDING}#t=1445-1530"`);

    const customHtml = renderToStaticMarkup(
      <FileChip path={range.path} cite={range}>
        Quicksort partition
      </FileChip>,
    );
    expect(customHtml).not.toContain("24:05");
  });

  test("keeps page and line-range chip suffixes", () => {
    const pageCite = fullCitation(`${SLIDES}#page=12`)!;
    const pageHtml = renderToStaticMarkup(<FileChip path={pageCite.path} cite={pageCite} />);
    expect(pageHtml).toContain('<span class="tabular-nums"> · p. 12</span>');

    const lineCite = fullCitation(`${NOTES}:10-20`)!;
    const lineHtml = renderToStaticMarkup(<FileChip path={lineCite.path} cite={lineCite} />);
    expect(lineHtml).toContain('<span class="tabular-nums"> · L10–20</span>');
  });
});
