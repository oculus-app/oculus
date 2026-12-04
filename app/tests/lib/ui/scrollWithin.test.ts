import { afterEach, describe, expect, test } from "bun:test";

import { centreInScroller } from "@/lib/ui/scrollWithin";

type Box = { top: number; height: number };

/** A stand-in element: its rect, its parent, and how it overflows. */
function el(box: Box, parent: unknown = null, overflowY = "visible", offsetHeight = box.height) {
  return {
    parentElement: parent,
    overflowY,
    offsetHeight,
    scrollTop: 0,
    getBoundingClientRect: () => box,
  };
}

const real = globalThis.getComputedStyle;
afterEach(() => {
  globalThis.getComputedStyle = real;
});
function stubStyles() {
  globalThis.getComputedStyle = ((node: { overflowY: string }) => ({ overflowY: node.overflowY })) as never;
}

describe("centreInScroller", () => {
  test("moves the nearest scroller only, past a clipped ancestor between", () => {
    stubStyles();
    const shell = el({ top: 0, height: 800 }, null, "hidden");
    const table = el({ top: 100, height: 400 }, shell, "scroll");
    const group = el({ top: 100, height: 2000 }, table);
    const row = el({ top: 900, height: 40 }, group);
    centreInScroller(row as never);
    expect(table.scrollTop).toBe(620);
    expect(shell.scrollTop).toBe(0);
  });

  test("divides out the page zoom the rects carry", () => {
    stubStyles();
    const table = el({ top: 150, height: 600 }, null, "auto", 400);
    const row = el({ top: 1350, height: 60 }, table);
    centreInScroller(row as never);
    expect(table.scrollTop).toBe(620);
  });

  test("does nothing with no scroller above", () => {
    stubStyles();
    const row = el({ top: 900, height: 40 }, el({ top: 0, height: 800 }, null, "hidden"));
    expect(() => centreInScroller(row as never)).not.toThrow();
  });
});
