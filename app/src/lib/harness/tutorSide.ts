/**
 * The `?` side windows: which saved chat a finished question has, what its
 * turns are told, the message that withdraws a faulty question, and where a
 * window sits in the chat pane. Pure. docs/harness.md, "A finished question
 * has a side window".
 */
import { plainMathIn } from "./plainMath";
import type { SideQuestion, TutorQuestion } from "./tutorCards";

/** One saved side chat, as `harness/tutor/side/` names it. */
export interface SideChat {
  threadId: number;
  /** The row of the question's first block. */
  anchor: number;
  question: string;
}

export interface SideMessage {
  id: number;
  role: "student" | "window";
  text: string;
}

export const sideKey = ({ threadId, anchor, question }: SideChat) => `${threadId}:${anchor}:${question}`;

export const sideChat = (threadId: number, of: SideQuestion): SideChat => ({
  threadId,
  anchor: of.anchor,
  question: of.question.id,
});

interface Posed {
  id: string;
  kind: string;
  stem: string;
  options: string[];
}

export interface SideContext {
  question: Posed;
  outcome: {
    verdict: string;
    pick: number | null;
    correct: number | null;
    sure: number | null;
    answer: string | null;
    marks: string | null;
    why: string | null;
  };
  open: Posed | null;
}

const posed = ({ id, kind, stem, options }: TutorQuestion): Posed => ({ id, kind, stem, options });

/** What a window's turn is told about its question and the open one. A
 *  withdrawn question's result counts for nothing, so none of it is sent. */
export function sideContext(of: SideQuestion, open: TutorQuestion | null): SideContext {
  const result = of.faulty ? null : of.result;
  const marks = result?.marks;
  return {
    question: posed(of.question),
    outcome: {
      verdict: result?.verdict ?? "withdrawn",
      pick: result?.pick ?? null,
      correct: result ? of.correct : null,
      sure: result?.sure ?? null,
      answer: result?.thinking || null,
      marks: marks ? `${marks.got}/${marks.of}` : null,
      why: result ? of.why : null,
    },
    open: open && posed(open),
  };
}

/** A question's id as the app writes it to the tutor: `q2` is Q2. The cards
 *  carry no numbers, so the student is shown `questionLabel` instead. */
export const questionName = (id: string) => (/^q\d+$/i.test(id) ? id.toUpperCase() : id);

const LABEL_MAX = 48;

/** What a question asked, for naming it to the student: its stem as one plain
 *  line, cut at a word, or its kind where the stem has no words. */
export function questionLabel({ stem, kind }: Pick<TutorQuestion, "stem" | "kind">): string {
  const line = plainMathIn(stem).replace(/[*`~|$]+/g, "").replace(/\s+/g, " ").trim();
  if (!line) return `the ${kind} question`;
  if (line.length <= LABEL_MAX) return line;
  const cut = line.slice(0, LABEL_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LABEL_MAX / 2)).replace(/[\s,;:.]+$/, "")}…`;
}

/** The main-chat message that withdraws a question as faulty. */
export const withdrawMessage = (id: string) => `${questionName(id)} is faulty. Withdraw it and ask a replacement.`;

const WITHDRAW = /^([\w-]+) is faulty\. Withdraw it and ask a replacement\.[ \t\r\n]*$/;

/** The id, in lower case, a message withdraws, also one typed by hand; null
 *  for any other message. */
export function parseWithdraw(message: string | null | undefined): string | null {
  return (message ? WITHDRAW.exec(message)?.[1].toLowerCase() : null) ?? null;
}

/** A withdraw message as its bubble draws it, naming the question by its
 *  words; null for any other message, or one whose question is not in `sides`
 *  (the newest question with that id is the one it withdraws). */
export function withdrawText(message: string | null | undefined, sides: Iterable<SideQuestion>): string | null {
  const id = parseWithdraw(message);
  if (!id) return null;
  let found: TutorQuestion | null = null;
  for (const { question } of sides) if (question.id.toLowerCase() === id) found = question;
  return found && `“${questionLabel(found)}” is faulty. Withdraw it and ask a replacement.`;
}

/** A window's place and size, in the chat pane's layout pixels. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The chat pane: its size, and what its header and message box take. */
export interface Pane {
  width: number;
  height: number;
  header: number;
  dock: number;
  /** What floating Thread info takes on the right, or 0. */
  aside: number;
}

/** Below this pane width a window opens smaller. */
export const NARROW_PANE = 720;
const SIZE = { w: 360, h: 400 };
const NARROW_SIZE = { w: 300, h: 320 };
export const MIN_BOX = { w: 260, h: 220 };
const EDGE = 8;
const STEP = 28;
const GAP = 4;

const within = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

type Bounds = Pick<Pane, "width" | "height"> & Partial<Pick<Pane, "header" | "dock">>;

/** The highest a window may sit: clear of the chat header, which holds End
 *  session, where the pane says how tall it is. */
const topOf = ({ header }: Bounds) => (header ? header + EDGE : EDGE);

/** The lowest a window may reach: above the message box where the pane says
 *  how tall it is. A pane that shrinks (page zoom up) moves a saved window up
 *  rather than leaving it over the box. */
const floorOf = ({ height, dock }: Bounds) => height - (dock ? dock + GAP : EDGE);

/** `box` held inside the pane, shrunk where the pane is smaller. */
export function clampBox(box: Box, pane: Bounds): Box {
  const top = topOf(pane);
  const floor = floorOf(pane);
  const w = within(box.w, MIN_BOX.w, pane.width - EDGE * 2);
  const h = within(box.h, MIN_BOX.h, floor - top);
  return {
    w,
    h,
    x: within(box.x, EDGE, pane.width - w - EDGE),
    y: within(box.y, top, floor - h),
  };
}

/** Where a window opens: the bottom right of the chat column, above the
 *  message box. Beside the leftmost of the `pinned` windows, narrower where
 *  the room is under a full width, or a step up and left of it where there is
 *  less than the least width. */
export function defaultBox(pane: Pane, pinned: readonly Box[]): Box {
  const narrow = pane.width < NARROW_PANE;
  const { h: tall, ...size } = narrow ? NARROW_SIZE : SIZE;
  let { w } = size;
  const space = pane.height - pane.header - pane.dock - 12;
  const h = Math.max(Math.min(tall, space), MIN_BOX.h);
  let x = pane.width - w - Math.max(pane.aside, 12);
  let y = pane.height - pane.dock - h - GAP;
  const left = pinned.reduce<Box | null>((a, b) => (!a || b.x < a.x ? b : a), null);
  if (left) {
    const room = left.x - EDGE * 2;
    if (room >= MIN_BOX.w) {
      w = Math.min(w, room);
      x = left.x - w - EDGE;
    } else {
      x = left.x - STEP;
      y = Math.max(topOf(pane), left.y - STEP);
    }
  }
  return clampBox({ x, y, w, h }, pane);
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** `boxes` held inside the pane and clear of each other, for when the pane
 *  shrinks (page zoom up) under windows that sat side by side. Left to right,
 *  a window that overlaps one placed moves to the first free place beside any
 *  placed one (narrowed to the room there, to no less than `MIN_BOX.w`); with
 *  none, the windows placed so far and it are packed along
 *  the pane; with no room for that, a step up and left of the last, so its
 *  header stays reachable. A window with a higher `rank` (the one in front,
 *  which the student last touched) is placed first and so keeps its place;
 *  among equals the one further left does. Each result is in the order given. */
export function separate(boxes: readonly Box[], pane: Bounds, rank: readonly number[] = []): Box[] {
  const out = boxes.map((b) => clampBox(b, pane));
  const placed: number[] = [];
  const order = out.map((_, i) => i).sort((a, b) => (rank[b] ?? 0) - (rank[a] ?? 0) || out[a].x - out[b].x);
  const clear = (c: Box) => !placed.some((o) => overlaps(c, out[o]));
  for (const i of order) {
    if (!clear(out[i])) {
      const box = out[i];
      const beside = placed
        .flatMap((o) => {
          const at = out[o];
          const gap = pane.width - EDGE - (at.x + at.w + EDGE);
          const room = at.x - EDGE * 2;
          return [
            { ...box, x: at.x + at.w + EDGE, w: Math.min(box.w, gap) },
            { ...box, x: at.x - EDGE - Math.min(box.w, room), w: Math.min(box.w, room) },
          ];
        })
        .find((c) => c.w >= MIN_BOX.w && c.x >= EDGE && c.x + c.w <= pane.width - EDGE && clear(c));
      if (beside) out[i] = beside;
      else if (!pack([...placed, i], out, pane)) {
        const last = out[placed[placed.length - 1]];
        out[i] = clampBox({ ...box, x: last.x - STEP, y: last.y - STEP }, pane);
      }
    }
    placed.push(i);
  }
  return out;
}

/** The boxes at `at`, in a row from the left, each as far left as it was
 *  and no nearer the one before than EDGE, then pulled back from the right
 *  edge. Where the row is wider than the pane, the boxes narrow to share it
 *  (to no less than `MIN_BOX.w`); false, changing nothing, where even that
 *  does not fit. */
function pack(at: number[], out: Box[], pane: Bounds): boolean {
  const row = [...at].sort((a, b) => out[a].x - out[b].x);
  const right = pane.width - EDGE;
  const share = Math.floor((pane.width - EDGE * (row.length + 1)) / row.length);
  const fit = (widths: number[]) => {
    const x = row.map((i) => out[i].x);
    for (let k = 1; k < row.length; k++) x[k] = Math.max(x[k], x[k - 1] + widths[k - 1] + EDGE);
    const last = row.length - 1;
    x[last] = Math.min(x[last], right - widths[last]);
    for (let k = last - 1; k >= 0; k--) x[k] = Math.min(x[k], x[k + 1] - widths[k] - EDGE);
    return x[0] < EDGE ? null : x;
  };
  let widths = row.map((i) => out[i].w);
  let x = fit(widths);
  if (!x && share >= MIN_BOX.w) {
    widths = widths.map((w) => Math.min(w, share));
    x = fit(widths);
  }
  if (!x) return false;
  row.forEach((i, k) => (out[i] = { ...out[i], x: x[k], w: widths[k] }));
  return true;
}

export const HANDLES = ["n", "s", "e", "w", "nw", "ne", "sw", "se"] as const;
export type Handle = (typeof HANDLES)[number];

/** `box` dragged by `(dx, dy)`: moved by its header, or resized from an edge
 *  or corner, the opposite side staying put. */
export function dragBox(box: Box, by: Handle | "move", dx: number, dy: number, pane: Bounds): Box {
  if (by === "move") return clampBox({ ...box, x: box.x + dx, y: box.y + dy }, pane);
  let left = box.x;
  let top = box.y;
  let right = box.x + box.w;
  let bottom = box.y + box.h;
  if (by.includes("w")) left = Math.min(Math.max(EDGE, left + dx), right - MIN_BOX.w);
  if (by.includes("e")) right = Math.max(Math.min(pane.width - EDGE, right + dx), left + MIN_BOX.w);
  if (by.includes("n")) top = Math.min(Math.max(topOf(pane), top + dy), bottom - MIN_BOX.h);
  if (by.includes("s")) bottom = Math.max(Math.min(floorOf(pane), bottom + dy), top + MIN_BOX.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}
