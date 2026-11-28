/**
 * Code in a message box. A draft that is exactly one backtick fence is code:
 * the box shows what is inside, and the fence is what is stored and sent, so
 * the format survives a relaunch, the stash and a hand-back with no flag of
 * its own. Anything else is text. Also the code box's key edits. Pure.
 * docs/harness.md, "The message box in a tutoring chat".
 */

export interface CodeDraft {
  /** The fence's tag, empty for plain code. */
  language: string;
  code: string;
}

const OPENING = /^(`{3,})([^`\n]*)$/;
const RUN = /^[ \t]*(`{3,})/gm;

/** A fence longer than any line of `code` that could close it. */
function fenceFor(code: string): string {
  let longest = 2;
  for (const [, run] of code.matchAll(RUN)) longest = Math.max(longest, run.length);
  return "`".repeat(longest + 1);
}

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

/** Nothing of the student's: blank text, or a code box holding no code. */
export const isBlankDraft = (draft: string) => !(readCode(draft)?.code ?? draft).trim();

/** The Text / Code switch, which loses nothing either way. */
export const asCode = (draft: string, language: string) => (readCode(draft) ? draft : writeCode(language, draft));
export const asText = (draft: string) => readCode(draft)?.code ?? draft;

const BACKTICKS = /^```[ \t]*([\w+#.-]*)[ \t]*$/;

/** The empty code box that Return opens in a text box holding only three
 *  backticks, with a language after them or `fallback`; null otherwise. */
export function backtickSwitch(draft: string, fallback: string): string | null {
  const typed = BACKTICKS.exec(draft.replace(/\n+$/, ""));
  return typed ? writeCode(typed[1] || fallback, "") : null;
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

/** A key's edit in the code box: the text to put over `start`–`end`, and the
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
