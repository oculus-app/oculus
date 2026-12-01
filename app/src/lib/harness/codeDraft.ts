/**
 * Code in a message box. Code is a backtick fence in the draft, anywhere in
 * it, so the format survives a relaunch, the stash and a hand-back with no
 * flag of its own; a draft that is exactly one fence is a code answer. Also
 * the keys a code block takes. Pure. docs/harness.md, "Code in the message
 * box".
 */

import { fenceFor } from "@/lib/markdown/fences";

export interface CodeDraft {
  /** The fence's tag, empty for plain code. */
  language: string;
  code: string;
}

const OPENING = /^(`{3,})([^`\n]*)$/;

export function writeCode(language: string, code: string): string {
  const fence = fenceFor(code);
  return `${fence}${language}\n${code}\n${fence}`;
}

const closes = (line: string, fence: string) => {
  const end = line.trimEnd();
  return end.length >= fence.length && /^`+$/.test(end);
};

/** `draft` as code, or null where it is text. */
export function readCode(draft: string): CodeDraft | null {
  const lines = draft.split("\n");
  const open = OPENING.exec(lines[0]);
  if (!open || lines.length < 2 || !closes(lines[lines.length - 1], open[1])) return null;
  const inside = lines.slice(1, -1);
  if (inside.some((line) => closes(line, open[1]))) return null;
  return { language: open[2].trim(), code: inside.join("\n") };
}

/** Nothing of the student's: blank text, or a lone code block holding no code. */
export const isBlankDraft = (draft: string) => !(readCode(draft)?.code ?? draft).trim();

const BACKTICKS = /^```[ \t]*([\w+#.-]*)[ \t]*$/;

/** The tag a line of three backticks opens a block with (`fallback` when it
 *  names none), or null for any other line. */
export function typedFence(line: string, fallback: string): string | null {
  const typed = BACKTICKS.exec(line);
  return typed ? typed[1] || fallback : null;
}

/** A closed backtick fence in a draft, by offsets: its opening line, its
 *  closing line and the code between. */
export interface FencedBlock {
  /** The opening line's start and end. */
  from: number;
  openTo: number;
  /** The info string after the backticks. */
  info: string;
  infoFrom: number;
  /** The closing line's start and end. */
  closeFrom: number;
  to: number;
  /** The code's start and end; equal for a block with no code line. */
  codeFrom: number;
  codeTo: number;
}

/** Every closed fence in `text`, by `codeSegments`' rules: an opening line of
 *  three or more backticks and a tag, closed by a line of at least as many. */
export function fencedBlocks(text: string): FencedBlock[] {
  const out: FencedBlock[] = [];
  const lines = text.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  for (let i = 0; i < lines.length; i++) {
    const open = OPENING.exec(lines[i]);
    if (!open) continue;
    let end = -1;
    for (let j = i + 1; j < lines.length && end < 0; j++) if (closes(lines[j], open[1])) end = j;
    if (end < 0) continue;
    const from = starts[i];
    const openTo = from + lines[i].length;
    const closeFrom = starts[end];
    const codeFrom = Math.min(openTo + 1, closeFrom);
    out.push({
      from,
      openTo,
      info: open[2],
      infoFrom: from + open[1].length,
      closeFrom,
      to: closeFrom + lines[end].length,
      codeFrom,
      codeTo: Math.max(codeFrom, closeFrom - 1),
    });
    i = end;
  }
  return out;
}

/** Two drafts as one, `above` first. Where either is code, so is the result,
 *  except text followed by code, which stays text holding the fence. */
export function joinDrafts(above: string, below: string): string {
  if (isBlankDraft(above)) return below;
  if (isBlankDraft(below)) return above;
  const first = readCode(above);
  const second = readCode(below);
  if (first) return writeCode(first.language || (second?.language ?? ""), `${first.code}\n${second?.code ?? below}`);
  return `${above.trimEnd()}\n\n${below}`;
}

export type Segment = { kind: "text"; text: string } | { kind: "code"; language: string; code: string };

/** A message as its text and its fenced code, for drawing the code as code. */
export function codeSegments(message: string): Segment[] {
  const out: Segment[] = [];
  const lines = message.split("\n");
  let text: string[] = [];
  const flush = () => {
    const joined = text.join("\n").replace(/^\n+|\n+$/g, "");
    if (joined) out.push({ kind: "text", text: joined });
    text = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const open = OPENING.exec(lines[i]);
    let end = -1;
    if (open) for (let j = i + 1; j < lines.length && end < 0; j++) if (closes(lines[j], open[1])) end = j;
    if (!open || end < 0) {
      text.push(lines[i]);
      continue;
    }
    flush();
    out.push({ kind: "code", language: open[2].trim(), code: lines.slice(i + 1, end).join("\n") });
    i = end;
  }
  flush();
  return out;
}

const INDENT = "    ";

/** A key's edit in a code block: the text to put over `start`–`end`, and the
 *  selection after it. */
export interface CodeEdit {
  start: number;
  end: number;
  insert: string;
  select: [number, number];
}

const lineStart = (value: string, at: number) => value.lastIndexOf("\n", at - 1) + 1;

/** Return keeps the line's indent. */
export function codeNewLine(value: string, start: number, end: number): CodeEdit {
  const before = value.slice(lineStart(value, start), start);
  const insert = `\n${/^[ \t]*/.exec(before)![0]}`;
  return { start, end, insert, select: [start + insert.length, start + insert.length] };
}

/** Tab indents at the caret, or every line of a selection that spans lines;
 *  with Shift it takes one indent off the selected lines. */
export function codeIndent(value: string, start: number, end: number, back: boolean): CodeEdit {
  if (!back && !value.slice(start, end).includes("\n"))
    return { start, end, insert: INDENT, select: [start + INDENT.length, start + INDENT.length] };
  const from = lineStart(value, start);
  // A selection ending at a line's start leaves that line alone.
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const next = value.indexOf("\n", last);
  const to = next < 0 ? value.length : next;
  const lines = value.slice(from, to).split("\n");
  const moved = lines.map((line) => (back ? line.replace(/^(?: {1,4}|\t)/, "") : line && INDENT + line));
  const insert = moved.join("\n");
  const first = moved[0].length - lines[0].length;
  const all = insert.length - (to - from);
  const a = Math.max(from, start + first);
  return { start: from, end: to, insert, select: [a, Math.max(a, end + all)] };
}
