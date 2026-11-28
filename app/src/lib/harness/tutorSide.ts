/**
 * The `?` side windows: which saved chat a finished question has, what its
 * turns are told, the message that withdraws a faulty question, and where a
 * window sits in the chat pane. Pure. docs/harness.md, "A finished question
 * has a side window".
 */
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

/** A question's id as the app writes it to the student: `q2` is Q2. */
export const questionName = (id: string) => (/^q\d+$/i.test(id) ? id.toUpperCase() : id);

/** The main-chat message that withdraws a question as faulty. */
export const withdrawMessage = (id: string) => `${questionName(id)} is faulty. Withdraw it and ask a replacement.`;

const WITHDRAW = /^([\w-]+) is faulty\. Withdraw it and ask a replacement\.[ \t\r\n]*$/;

/** The id, in lower case, a message withdraws, also one typed by hand; null
 *  for any other message. */
export function parseWithdraw(message: string | null | undefined): string | null {
  return (message ? WITHDRAW.exec(message)?.[1].toLowerCase() : null) ?? null;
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

const within = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

type Bounds = Pick<Pane, "width" | "height"> & Partial<Pick<Pane, "header">>;

/** The highest a window may sit: clear of the chat header, which holds End
 *  session, where the pane says how tall it is. */
const topOf = ({ header }: Bounds) => (header ? header + EDGE : EDGE);

/** `box` held inside the pane, shrunk where the pane is smaller. */
export function clampBox(box: Box, pane: Bounds): Box {
  const top = topOf(pane);
  const w = within(box.w, MIN_BOX.w, pane.width - EDGE * 2);
  const h = within(box.h, MIN_BOX.h, pane.height - top - EDGE);
  return {
    w,
    h,
    x: within(box.x, EDGE, pane.width - w - EDGE),
    y: within(box.y, top, pane.height - h - EDGE),
  };
}

/** Where a window opens: the bottom right of the chat column, above the
 *  message box. Beside the leftmost of the `pinned` windows, or a step up and
 *  left of it where there is no room. */
export function defaultBox(pane: Pane, pinned: readonly Box[]): Box {
  const narrow = pane.width < NARROW_PANE;
  const { w, h: tall } = narrow ? NARROW_SIZE : SIZE;
  const room = pane.height - pane.header - pane.dock - 12;
  const h = Math.max(Math.min(tall, room), MIN_BOX.h);
  let x = pane.width - w - Math.max(pane.aside, 12);
  let y = pane.height - pane.dock - h - 4;
  const left = pinned.reduce<Box | null>((a, b) => (!a || b.x < a.x ? b : a), null);
  if (left) {
    if (left.x - w - EDGE >= EDGE) x = left.x - w - EDGE;
    else {
      x = left.x - STEP;
      y = Math.max(topOf(pane), left.y - STEP);
    }
  }
  return clampBox({ x, y, w, h }, pane);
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
  if (by.includes("s")) bottom = Math.max(Math.min(pane.height - EDGE, bottom + dy), top + MIN_BOX.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}
