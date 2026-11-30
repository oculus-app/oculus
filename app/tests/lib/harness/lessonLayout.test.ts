import { describe, expect, test } from "bun:test";
import { fitLesson, layoutLesson, mapSteps, replyCut, REPLY_VIEW, type LessonLayout } from "@/lib/harness/lessonLayout";
import { parseMap, type LessonMapData } from "@/lib/harness/tutorSession";

/** `count` steps named n1…, and arrows as "1>2". */
function map(count: number, ...arrows: string[]): LessonMapData {
  const lines = Array.from({ length: count }, (_, i) => `n${i + 1} [todo] Step ${i + 1}`);
  const edges = arrows.map((a) => a.split(">").map((n) => `n${n}`).join(" --> "));
  return parseMap(["---", ...lines, ...edges].join("\n"))!;
}

/** An arrow's corner points: its path with each curve taken at its control. */
function points(d: string): [number, number][] {
  const out: [number, number][] = [];
  for (const [, command, args] of d.matchAll(/([MLQ])([^MLQ]+)/g)) {
    const n = args.trim().split(" ").map(Number);
    if (command === "Q") out.splice(-1, 1, [n[0], n[1]], [n[2], n[3]]);
    else out.push([n[0], n[1]]);
  }
  return out;
}

const at = (layout: LessonLayout) => layout.boxes.map(({ x, y }) => [x, y]);

/** Every straight run of every arrow that crosses a box's inside. */
function through(layout: LessonLayout): string[] {
  const { width, height } = layout.box;
  return layout.arrows.flatMap((d) => {
    const line = points(d);
    return line.slice(1).flatMap(([x2, y2], i) => {
      const [x1, y1] = line[i];
      return layout.boxes
        .filter(
          (box) =>
            Math.max(x1, x2) > box.x + 0.5 && Math.min(x1, x2) < box.x + width - 0.5 &&
            Math.max(y1, y2) > box.y + 0.5 && Math.min(y1, y2) < box.y + height - 0.5,
        )
        .map((box) => `${d} through ${box.node.id}`);
    });
  });
}

/** Pairs of arrows with upright or level runs lying along each other. */
function stacked(layout: LessonLayout): string[] {
  const runs = layout.arrows.map((d) => {
    const line = points(d);
    return line.slice(1).map((b, i) => [line[i], b]);
  });
  const along = ([a, b]: number[][], [c, e]: number[][]) =>
    [0, 1].some((k) => {
      const o = 1 - k;
      const shared = Math.min(Math.max(a[o], b[o]), Math.max(c[o], e[o])) - Math.max(Math.min(a[o], b[o]), Math.min(c[o], e[o]));
      return a[k] === b[k] && c[k] === e[k] && Math.abs(a[k] - c[k]) < 4 && shared > 6;
    });
  return runs.flatMap((one, i) =>
    runs
      .slice(i + 1)
      .flatMap((other) => (one.some((x) => other.some((y) => along(x, y))) ? [`${layout.arrows[i]} along another`] : [])),
  );
}

/** One step, three branches off it, and the goal they meet at. */
const fan = map(5, "1>2", "1>3", "1>4", "2>5", "3>5", "4>5");

describe("a lesson map's layout", () => {
  test("ranks run down by prerequisite and left to right by teaching order", () => {
    const layout = layoutLesson(fan);
    expect(at(layout)).toEqual([
      [222, 2],
      [2, 110],
      [222, 110],
      [442, 110],
      [222, 218],
    ]);
    expect([layout.width, layout.height]).toEqual([644, 288]);
    expect(layout.arrows).toHaveLength(6);
  });

  test("arrows are right-angled, each with its own point on a box edge", () => {
    const { arrows } = layoutLesson(fan);
    for (const d of arrows) {
      const line = points(d.replace(/L[^LQ]+Q/g, "Q"));
      expect(line.length).toBeGreaterThan(1);
    }
    expect(arrows.map((d) => points(d)[0].join())).toEqual(["272,70", "322,70", "372,70", "102,178", "322,178", "542,178"]);
    expect(arrows.map((d) => points(d).at(-1)!.join())).toEqual(["102,110", "322,110", "542,110", "272,218", "322,218", "372,218"]);
  });

  test("an arrow that skips a rank takes its own lane, behind no box", () => {
    const layout = layoutLesson(map(8, "1>2", "2>3", "2>4", "2>5", "3>6", "4>7", "5>8", "6>8", "7>8"));
    expect(through(layout)).toEqual([]);
    // Steps 6 and 7 stay left of the lane under step 5.
    const [five, six, seven] = [4, 5, 6].map((i) => layout.boxes[i]);
    expect(six.x).toBeLessThan(seven.x);
    expect(seven.x).toBeLessThan(five.x);
    expect(through(layoutLesson(map(4, "1>2", "2>3", "3>4", "1>4")))).toEqual([]);
  });

  test("two arrows that trade columns stay apart", () => {
    expect(stacked(layoutLesson(map(5, "2>3", "1>4", "4>5")))).toEqual([]);
  });

  test("no arrow passes behind a box or along another in small maps", () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let trial = 0; trial < 400; trial++) {
      const count = 2 + Math.floor(random() * 8);
      const arrows: string[] = [];
      for (let b = 2; b <= count; b++)
        for (let a = 1; a < b; a++) if (random() < 0.3) arrows.push(`${a}>${b}`);
      const layout = layoutLesson(map(count, ...arrows));
      expect(through(layout)).toEqual([]);
      expect(stacked(layout)).toEqual([]);
      expect(layout.arrows.join()).not.toContain("NaN");
      for (const d of layout.arrows) {
        const line = points(d);
        const { width, height } = layout.box;
        const on = ([x, y]: [number, number], edge: number) =>
          layout.boxes.some((box) => box.y + edge === y && x >= box.x + 8 && x <= box.x + width - 8);
        expect([d, on(line[0], height), on(line.at(-1)!, 0)]).toEqual([d, true, true]);
      }
      for (const a of layout.boxes)
        for (const b of layout.boxes)
          if (a !== b && a.y === b.y) expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(layout.box.width + 19);
    }
  });

  test("arrows fanning one way turn at their own heights and don't cross", () => {
    const layout = layoutLesson(map(5, "1>2", "1>3", "1>4", "1>5"));
    const runs = layout.arrows.map((d) => {
      const line = points(d);
      return line.slice(1).map(([x2, y2], i) => ({ x1: line[i][0], y1: line[i][1], x2, y2 }));
    });
    const levels = runs.flat().filter((r) => r.y1 === r.y2 && Math.abs(r.x2 - r.x1) > 20);
    expect(new Set(levels.map((r) => r.y1)).size).toBe(2);
    const between = (v: number, a: number, b: number) => v > Math.min(a, b) && v < Math.max(a, b);
    const crossed = runs.flatMap((arrow, i) =>
      arrow
        .filter((r) => r.y1 === r.y2)
        .flatMap((level) =>
          runs.flatMap((other, j) =>
            i === j ? [] : other.filter((r) => r.x1 === r.x2 && between(r.x1, level.x1, level.x2) && between(level.y1, r.y1, r.y2)),
          ),
        ),
    );
    expect(crossed).toEqual([]);
  });

  test("a step that needs nothing sits just above the first that needs it", () => {
    const { boxes } = layoutLesson(map(4, "1>2", "2>4", "3>4"));
    expect(boxes[2].y).toBe(boxes[1].y);
    expect(boxes[0].y).toBeLessThan(boxes[2].y);
  });

  test("an arrow that closes a loop is left out, the one against teaching order first", () => {
    const looped = map(3, "3>1", "1>2", "2>3", "2>2");
    expect(layoutLesson(looped).arrows).toHaveLength(2);
    expect(mapSteps(looped).map((s) => s.needs)).toEqual([[], [1], [2]]);
  });

  test("boxes grow to hold a long label", () => {
    const long = parseMap("---\nn1 [told] Characteristic equation and its discriminant for a damped spring system")!;
    expect(layoutLesson(long).box.height).toBeGreaterThan(68);
    expect(layoutLesson(fan).box.height).toBe(68);
  });

  test("the meta line numbers a step, names the goal and leaves to do unsaid", () => {
    const parsed = parseMap("---\na [told] One\nb [current] Two\nc [todo] Three\na --> b\nb --> c")!;
    expect(layoutLesson(parsed).boxes.map((box) => box.meta)).toEqual(["1 · Told, not checked", "2 · Current", "3 · Goal"]);
    // Two ends make no goal.
    expect(mapSteps(map(3, "1>2", "1>3")).some((s) => s.goal)).toBe(false);
  });

  test("a reply cuts a tall drawing around its current step", () => {
    expect(replyCut(layoutLesson(fan))).toBeNull();
    const chain = (current: number) => {
      const lines = Array.from({ length: 9 }, (_, i) => `n${i + 1} [${i + 1 === current ? "current" : "todo"}] Step ${i + 1}`);
      const edges = Array.from({ length: 8 }, (_, i) => `n${i + 1} --> n${i + 2}`);
      return layoutLesson(parseMap(["---", ...lines, ...edges].join("\n"))!);
    };
    // A plan has no current step, so it shows from the top.
    expect(replyCut(chain(0))).toBe(0);
    expect(replyCut(chain(1))).toBe(0);
    const middle = chain(5);
    expect(replyCut(middle)).toBe(middle.boxes[4].y + middle.box.height / 2 - REPLY_VIEW / 2);
    const last = chain(9);
    expect(replyCut(last)).toBe(last.height - REPLY_VIEW);
  });

  test("a narrow column takes narrower boxes, then no drawing", () => {
    expect(fitLesson(fan, 0)!.box.width).toBe(200);
    expect(fitLesson(fan, 720)!.box.width).toBe(200);
    expect(fitLesson(fan, 600)!.box.width).toBe(160);
    expect(fitLesson(fan, 340)).toBeNull();
  });
});
