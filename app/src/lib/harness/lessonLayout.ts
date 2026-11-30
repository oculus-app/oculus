/**
 * Where a lesson map's boxes and arrows go, in px. Ranks run top to bottom by
 * prerequisite depth and each rank left to right in teaching order. Arrows are
 * right-angled, each with its own point on a box edge, and one that skips a
 * rank takes a lane of its own, so none passes behind a box. Pure; drawn by
 * `components/harness/tutor/LessonMap.tsx`.
 */
import { STATUS_WORD, type LessonMapData, type MapNode } from "./tutorSession";

/** Box widths, widest first: a map too wide for its column tries the next. */
export const BOX_WIDTHS = [200, 160] as const;

const GAP_X = 20;
const GAP_Y = 40;
/** The width an arrow's lane takes in a rank it only passes through. */
const LANE = 16;
/** The least height between two arrows' level runs in one gap. */
const TRACK = 12;
const RADIUS = 8;
/** Room for an edge box's border. */
const PAD = 2;

/** One step as both the drawing and the list tell it. */
export interface MapStep {
  node: MapNode;
  /** Its place in teaching order, from 1, as the panel counts it. */
  n: number;
  /** The numbers of the steps it needs directly. */
  needs: number[];
  /** The one step the map ends at. */
  goal: boolean;
}

export interface MapBox extends MapStep {
  /** The line under the label. */
  meta: string;
  x: number;
  y: number;
}

export interface LessonLayout {
  width: number;
  height: number;
  box: { width: number; height: number };
  boxes: MapBox[];
  /** SVG path data, each ending on the box that needs the other. */
  arrows: string[];
}

type Edge = [number, number];

/** The map's arrows by node index, less repeats and any that would close a
 *  loop; those against the teaching order are the first to go. */
function acyclic({ nodes, edges }: LessonMapData): Edge[] {
  const at = new Map(nodes.map((node, i) => [node.id, i]));
  const wanted = edges.map(([a, b]): Edge => [at.get(a)!, at.get(b)!]);
  const kept: Edge[] = [];
  const reaches = (from: number, to: number, seen = new Set<number>()): boolean =>
    from === to || (!seen.has(from) && !!seen.add(from) && kept.some(([a, b]) => a === from && reaches(b, to, seen)));
  for (const [a, b] of [...wanted.filter(([a, b]) => a < b), ...wanted.filter(([a, b]) => a > b)]) {
    if (!kept.some(([x, y]) => x === a && y === b) && !reaches(b, a)) kept.push([a, b]);
  }
  return kept;
}

function stepsOf(map: LessonMapData, edges: Edge[]): MapStep[] {
  const ends = map.nodes.map((_, i) => i).filter((i) => !edges.some(([a]) => a === i));
  return map.nodes.map((node, i) => ({
    node,
    n: i + 1,
    needs: edges.filter(([, b]) => b === i).map(([a]) => a + 1).sort((a, b) => a - b),
    goal: edges.length > 0 && ends.length === 1 && ends[0] === i,
  }));
}

export const mapSteps = (map: LessonMapData): MapStep[] => stepsOf(map, acyclic(map));

/** A step's number, "Goal" and status. A step to do has only its mark. */
const metaOf = ({ n, goal, node }: MapStep) =>
  [String(n), goal && "Goal", node.status !== "todo" && STATUS_WORD[node.status]].filter(Boolean).join(" · ");

/** How many lines `text` takes at `per` narrow characters a line. Wide scripts
 *  count double. An estimate, on the generous side. */
function lines(text: string, per: number): number {
  let count = 1;
  let used = 0;
  for (const word of text.split(/\s+/)) {
    let size = [...word].reduce((sum, c) => sum + (c.codePointAt(0)! >= 0x2e80 ? 2 : 1), 0);
    if (used && used + 1 + size <= per) {
      used += 1 + size;
      continue;
    }
    if (used) count++;
    for (; size > per; size -= per) count++;
    used = size;
  }
  return count;
}

/** Each node's rank: one below the deepest step it needs, and a step that needs
 *  nothing sits just above the first that needs it. */
function ranksOf(count: number, edges: Edge[]): number[] {
  const memo: number[] = [];
  const depth = (i: number): number =>
    (memo[i] ??= Math.max(0, ...edges.filter(([, b]) => b === i).map(([a]) => depth(a) + 1)));
  const ranks = Array.from({ length: count }, (_, i) => depth(i));
  return ranks.map((rank, i) => {
    const under = edges.filter(([a]) => a === i).map(([, b]) => ranks[b]);
    return !edges.some(([, b]) => b === i) && under.length ? Math.min(...under) - 1 : rank;
  });
}

/** A box, or an arrow's lane through a rank. `x` is its centre. */
interface Item {
  node: number | null;
  width: number;
  above: Item[];
  below: Item[];
  x: number | null;
}

const mean = (items: Item[]) => {
  const placed = items.flatMap((item) => (item.x == null ? [] : [item.x]));
  return placed.length ? placed.reduce((a, b) => a + b, 0) / placed.length : null;
};

/** The centres nearest to `wanted` that keep this order and each pair apart. */
function spread(items: Item[], wanted: number[]): number[] {
  const offsets: number[] = [];
  items.forEach((item, i) => {
    offsets.push(i ? offsets[i - 1] + (items[i - 1].width + item.width) / 2 + GAP_X : 0);
  });
  // Pool adjacent violators: neighbours wanting to overlap move as one block.
  const blocks: { sum: number; n: number }[] = [];
  wanted.forEach((want, i) => {
    let block = { sum: want - offsets[i], n: 1 };
    while (blocks.length) {
      const last = blocks[blocks.length - 1];
      if (last.sum / last.n < block.sum / block.n) break;
      blocks.pop();
      block = { sum: last.sum + block.sum, n: last.n + block.n };
    }
    blocks.push(block);
  });
  return blocks.flatMap(({ sum, n }) => Array<number>(n).fill(sum / n)).map((x, i) => x + offsets[i]);
}

/** Orders and places one rank under the ranks above it. Boxes keep their given
 *  order; a lane goes in where the arrow above it already runs. */
function place(rank: Item[]) {
  const want = (item: Item) => mean(item.above) ?? mean(item.below) ?? 0;
  const order = rank.filter((item) => item.node != null);
  const lanes = rank.filter((item) => item.node == null).sort((a, b) => want(a) - want(b));
  for (const lane of lanes) {
    const next = order.findIndex((item) => want(item) > want(lane));
    order.splice(next < 0 ? order.length : next, 0, lane);
  }
  spread(order, order.map(want)).forEach((x, i) => {
    order[i].x = x;
  });
}

/** One arrow's run from an item to the one in the rank below. */
interface Hop {
  from: Item;
  to: Item;
  x1: number;
  x2: number;
  track: number;
}

const level = (a: number, b: number) => Math.abs(a - b) < RADIUS;

/** Heights for turning hops whose level runs would meet, returning how many.
 *  One leaving over where another arrives turns first, so upright runs don't
 *  share a line; hops trading columns have one meet its box a little aside. */
function tracks(hops: Hop[]): number {
  const turning = hops.filter((hop) => Math.abs(hop.x1 - hop.x2) >= 1);
  const left = turning.filter((hop) => hop.x2 < hop.x1).sort((a, b) => a.x2 - b.x2);
  const right = turning.filter((hop) => hop.x2 > hop.x1).sort((a, b) => b.x2 - a.x2);
  const waiting = [...left, ...right];
  const done: Hop[] = [];
  const span = (hop: Hop) => [Math.min(hop.x1, hop.x2), Math.max(hop.x1, hop.x2)];
  let nudges = turning.length;
  while (waiting.length) {
    const free = waiting.findIndex((hop) => !waiting.some((other) => other !== hop && level(other.x1, hop.x2)));
    const stuck = free < 0 && nudges-- > 0 && waiting.find((hop) => hop.to.node != null);
    if (stuck) {
      stuck.x2 += TRACK;
      continue;
    }
    const [hop] = waiting.splice(Math.max(0, free), 1);
    const [start, end] = span(hop);
    const met = done.filter((other) => span(other)[0] < end + TRACK && start < span(other)[1] + TRACK);
    hop.track = Math.max(-1, ...met.map((other) => other.track)) + 1;
    done.push(hop);
  }
  return Math.max(0, ...done.map((hop) => hop.track + 1));
}

const round = (v: number) => Math.round(v * 10) / 10;

/** A right-angled line through `points`, its corners rounded. */
function path(points: [number, number][]): string {
  const rounded = points.map(([x, y]) => [round(x), round(y)]);
  const bends = rounded.filter(([x, y], i) => {
    const a = rounded[i - 1];
    const b = rounded[i + 1];
    return !a || !b || !((a[0] === x && x === b[0]) || (a[1] === y && y === b[1]));
  });
  const parts = bends.map(([x, y], i) => {
    if (i === 0) return `M${x} ${y}`;
    const next = bends[i + 1];
    if (!next) return `L${x} ${y}`;
    const [px, py] = bends[i - 1];
    const before = Math.hypot(x - px, y - py);
    const after = Math.hypot(next[0] - x, next[1] - y);
    const r = Math.min(RADIUS, before / 2, after / 2);
    const into = [x - ((x - px) / before) * r, y - ((y - py) / before) * r];
    const out = [x + ((next[0] - x) / after) * r, y + ((next[1] - y) / after) * r];
    return `L${into.map(round).join(" ")}Q${x} ${y} ${out.map(round).join(" ")}`;
  });
  return parts.join("");
}

export function layoutLesson(map: LessonMapData, boxWidth: number = BOX_WIDTHS[0]): LessonLayout {
  const edges = acyclic(map);
  const steps = stepsOf(map, edges);
  const ranks = ranksOf(map.nodes.length, edges);
  const rows: Item[][] = Array.from({ length: Math.max(...ranks) + 1 }, () => []);
  const add = (rank: number, node: number | null) => {
    const item: Item = { node, width: node == null ? LANE : boxWidth, above: [], below: [], x: null };
    rows[rank].push(item);
    return item;
  };
  const boxes = ranks.map((rank, i) => add(rank, i));
  const chains = edges.map(([a, b]) => {
    const through = Array.from({ length: ranks[b] - ranks[a] - 1 }, (_, i) => add(ranks[a] + 1 + i, null));
    const chain = [boxes[a], ...through, boxes[b]];
    chain.slice(1).forEach((item, i) => {
      item.above.push(chain[i]);
      chain[i].below.push(item);
    });
    return chain;
  });
  // The second pass puts a step that needs nothing over the steps that need it.
  for (let pass = 0; pass < 2; pass++) rows.forEach(place);

  const items = rows.flat();
  const shift = PAD - Math.min(...items.map((item) => item.x! - item.width / 2));
  for (const item of items) item.x! += shift;

  /** Where an arrow leaves or meets `item`, spread along a box's edge. */
  const port = (item: Item, others: Item[], other: Item) => {
    if (item.node == null) return item.x!;
    const order = [...others].sort((a, b) => a.x! - b.x!);
    return item.x! - item.width / 2 + (item.width * (order.indexOf(other) + 1)) / (order.length + 1);
  };
  const hops = chains.map((chain) =>
    chain.slice(1).map((to, i): Hop => {
      const from = chain[i];
      return { from, to, x1: port(from, from.below, to), x2: port(to, to.above, from), track: 0 };
    }),
  );

  const height = Math.max(
    68,
    ...steps.map(
      (step) =>
        20 +
        16 * lines(step.node.label, Math.floor((boxWidth - 50) / 6.4)) +
        14 * lines(metaOf(step), Math.floor((boxWidth - 50) / 5.5)),
    ),
  );
  const rankOf = new Map(rows.flatMap((row, rank) => row.map((item) => [item, rank] as const)));
  const counts = rows.map((_, rank) => tracks(hops.flat().filter((hop) => rankOf.get(hop.from) === rank)));
  const gaps = counts.map((count) => Math.max(GAP_Y, TRACK * (count + 1)));
  const tops = rows.map((_, rank) => PAD + gaps.slice(0, rank).reduce((sum, gap) => sum + height + gap, 0));

  const arrows = hops.map((chain) => {
    const points: [number, number][] = [];
    for (const hop of chain) {
      const rank = rankOf.get(hop.from)!;
      const bottom = tops[rank] + height;
      const level = bottom + (gaps[rank] * (hop.track + 1)) / (counts[rank] + 1);
      points.push([hop.x1, bottom]);
      if (Math.abs(hop.x1 - hop.x2) >= 1) points.push([hop.x1, level], [hop.x2, level]);
      points.push([Math.abs(hop.x1 - hop.x2) >= 1 ? hop.x2 : hop.x1, tops[rank + 1]]);
    }
    return path(points);
  });

  return {
    width: Math.ceil(Math.max(...items.map((item) => item.x! + item.width / 2)) + PAD),
    height: tops[rows.length - 1] + height + PAD,
    box: { width: boxWidth, height },
    boxes: steps.map((step, i) => ({
      ...step,
      meta: metaOf(step),
      x: round(boxes[i].x! - boxWidth / 2),
      y: tops[ranks[i]],
    })),
    arrows,
  };
}

/** The tallest drawing a reply shows whole. */
const REPLY_MAX = 480;
/** The height a reply shows of a taller one. */
export const REPLY_VIEW = 400;

/** The px of a drawing hidden above the part its reply shows, which holds the
 *  current step mid-view where there is one; null where it shows whole. */
export function replyCut({ height, box, boxes }: LessonLayout): number | null {
  if (height <= REPLY_MAX) return null;
  const now = boxes.find((b) => b.node.status === "current");
  if (!now) return 0;
  return Math.round(Math.min(height - REPLY_VIEW, Math.max(0, now.y + box.height / 2 - REPLY_VIEW / 2)));
}

/** The widest drawing that fits `width` px, or null where none does. An
 *  unmeasured column (0) takes the widest. */
export function fitLesson(map: LessonMapData, width: number): LessonLayout | null {
  for (const boxWidth of BOX_WIDTHS) {
    const layout = layoutLesson(map, boxWidth);
    if (!width || layout.width <= width) return layout;
  }
  return null;
}
