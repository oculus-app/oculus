/**
 * The `?` side windows: which saved chat a finished question has, what its
 * turns are told and run on, the message that withdraws a question as wrong
 * (sent from its card), and where a window sits in the chat pane. Pure. docs/harness.md, "A finished question
 * has a side window".
 */
import { plainMathIn } from "./plainMath";
import type { Provider } from "./providers";
import { sameId } from "./tutorBlocks";
import type { SideQuestion, TutorQuestion } from "./tutorCards";
import { QUESTION_KIND } from "./tutorPanel";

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

/** The agent, model and level a window's turns run on, once it has picked
 *  its own; until then they are the chat's. */
export interface SideSelection {
  provider: Provider;
  model: string | null;
  effort: string | null;
}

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
  if (!line) return `the ${QUESTION_KIND[kind].toLowerCase()} question`;
  if (line.length <= LABEL_MAX) return line;
  const cut = line.slice(0, LABEL_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LABEL_MAX / 2)).replace(/[\s,;:.]+$/, "")}…`;
}

/** The main-chat message that withdraws a question as faulty. */
export const withdrawMessage = (id: string) => `${questionName(id)} is faulty. Withdraw it and ask a replacement.`;

const WITHDRAW = /^([\w-]+) is faulty\. Withdraw it and ask a replacement\.[ \t\r\n]*$/;

/** The id (`sameId`) a message withdraws, also one typed by hand; null for
 *  any other message. */
export function parseWithdraw(message: string | null | undefined): string | null {
  const id = message ? WITHDRAW.exec(message)?.[1] : null;
  return id ? sameId(id) : null;
}

/** A withdraw message as its bubble draws it, naming the question by its
 *  words; null for any other message, or one whose question is not in `sides`
 *  (the newest question with that id is the one it withdraws). */
export function withdrawText(message: string | null | undefined, sides: Iterable<SideQuestion>): string | null {
  const id = parseWithdraw(message);
  if (!id) return null;
  let found: TutorQuestion | null = null;
  for (const { question } of sides) if (sameId(question.id) === id) found = question;
  return found && `Replace faulty question: “${questionLabel(found)}”`;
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

/** The highest a window may sit: clear of the chat header, where the pane
 *  says how tall it is. */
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

/** Two windows whose top-left corners are closer than a step on both axes:
 *  the one behind shows too little edge to grab. */
const stacked = (a: Box, b: Box) => Math.abs(a.x - b.x) < STEP && Math.abs(a.y - b.y) < STEP;

/** Where to step a stacked window, nearest first: up and left as a cascade
 *  does, then down and right, then along one side. */
const STEPS = [
  [-1, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const;

/** `box`, held inside the pane, stepped clear of every one of `others` it
 *  stacks on, still inside the pane. Where the pane has no free place it
 *  stays where it is. */
export function clearOf(box: Box, others: readonly Box[], pane: Bounds): Box {
  const held = clampBox(box, pane);
  const free = (b: Box) => !others.some((o) => stacked(b, o));
  if (free(held)) return held;
  for (let n = 1; n <= 8; n++) {
    for (const [dx, dy] of STEPS) {
      const next = clampBox({ ...held, x: held.x + dx * n * STEP, y: held.y + dy * n * STEP }, pane);
      if (free(next)) return next;
    }
  }
  return held;
}

/** Each window's box as drawn, in the order they opened: held inside the
 *  pane, and stepped clear of those opened before it, so a pane too small
 *  for two never hides one wholly under another. A closing window keeps its
 *  place but holds none: the one replacing it goes where it was. */
export function cascade(windows: readonly { box: Box; closing?: boolean }[], pane: Bounds): Box[] {
  const placed: Box[] = [];
  const taken: Box[] = [];
  for (const w of windows) {
    const box = clearOf(w.box, taken, pane);
    placed.push(box);
    if (!w.closing) taken.push(box);
  }
  return placed;
}

/** Where a window opens: the bottom right of the chat column, above the
 *  message box. Beside the leftmost of the `pinned` windows, narrower where
 *  the room is under a full width, or a step up and left of it where there is
 *  less than the least width; never stacked on one (`clearOf`). */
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
  return clearOf({ x, y, w, h }, pinned, pane);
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
