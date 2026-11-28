/**
 * Answering a tutor's question from the app: the message the answer panel
 * sends, stored in the thread as written, the layout of a written answer in
 * it, and the rules for the panel. Pure. docs/harness.md, "The answer panel".
 */
import { codeSegments, isBlankDraft, readCode, writeCode } from "./codeDraft";
import type { QuestionKind } from "./tutorCards";
import type { TutorMode } from "./types";

/** What an answer says: an option picked, an answer written (which is the
 *  message's `thinking`), or one of the panel's own words. */
export type AnswerSaid =
  | { kind: "option"; pick: number; text: string }
  | { kind: "written" }
  | { kind: AnswerWord };

export type AnswerWord = "unknown" | "hint" | "solution";

export interface AnswerMessage {
  /** The question's id. */
  id: string;
  said: AnswerSaid;
  sure: number | null;
  /** The box's words: the thinking on a pick, a written answer itself. */
  thinking: string;
}

const WORDS: Record<AnswerWord, string> = {
  unknown: "I don't know",
  hint: "hint",
  solution: "show the solution",
};

const HEAD = /^Answer to ([\w-]+): (?:option ([1-9]\d?), "(.*)"|(written|I don't know|hint|show the solution))[ \t]*(?:\r?\n|$)/;
const SURE = /^How sure: (100|\d{1,2})[ \t]*(?:\r?\n|$)/;

export function answerMessage({ id, said, sure, thinking }: AnswerMessage): string {
  const words =
    said.kind === "option"
      ? `option ${said.pick}, "${said.text.replace(/\s+/g, " ").trim()}"`
      : said.kind === "written"
        ? "written"
        : WORDS[said.kind];
  const head = [`Answer to ${id}: ${words}`, ...(sure == null ? [] : [`How sure: ${sure}`])].join("\n");
  if (!thinking) return head;
  // A pasted card's block opens only after a blank line (`splitPastedText`).
  return `${head}${thinking.startsWith("<pasted_text>") ? "\n\n" : "\n"}${thinking}`;
}

/** `answerMessage` undone, also for one typed by hand; null for any other
 *  message. */
export function parseAnswer(message: string | null | undefined): AnswerMessage | null {
  const head = message ? HEAD.exec(message) : null;
  if (!head) return null;
  const [line, id, pick, text, word] = head;
  let rest = message!.slice(line.length);
  const sure = SURE.exec(rest);
  if (sure) rest = rest.slice(sure[0].length);
  const said: AnswerSaid = pick
    ? { kind: "option", pick: Number(pick), text }
    : word === "written"
      ? { kind: "written" }
      : { kind: (Object.keys(WORDS) as AnswerWord[]).find((k) => WORDS[k] === word)! };
  return { id, said, sure: sure ? Number(sure[1]) : null, thinking: rest.replace(/^\n+/, "").trimEnd() };
}

const partLine = (part: string) => `Part (${part}):`;
const PART_LINE = /^Part \(([a-z])\):$/;

/** The words of a written answer from its boxes' drafts, one per part (one
 *  box where `parts` is empty). A blank part goes as its heading alone. */
export function writtenBody(parts: readonly string[], drafts: readonly string[]): string {
  const clean = (draft = "") => {
    if (isBlankDraft(draft)) return "";
    return readCode(draft) ? draft : draft.replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  };
  if (!parts.length) return clean(drafts[0]);
  if (parts.every((_, i) => !clean(drafts[i]))) return "";
  return parts.map((part, i) => [partLine(part), clean(drafts[i])].filter(Boolean).join("\n")).join("\n\n");
}

/** The lines of `body` that head a part: the first line and each later letter
 *  in turn, never one inside a code fence. */
function partHeads(body: string): { part: string; line: number }[] {
  const lines = body.split("\n");
  const heads: { part: string; line: number }[] = [];
  let fence = "";
  lines.forEach((line, i) => {
    const run = /^(`{3,})/.exec(line)?.[1];
    if (fence) {
      if (run && run.length >= fence.length && line.trim() === run) fence = "";
      return;
    }
    if (run) {
      fence = run;
      return;
    }
    const part = PART_LINE.exec(line)?.[1];
    const next = heads.length ? part! > heads[heads.length - 1].part : i === 0;
    if (part && next) heads.push({ part, line: i });
  });
  return heads;
}

/** A written answer for drawing: its text and code, under each part's name
 *  where it has parts. */
export function writtenSections(body: string): { part: string | null; body: string }[] {
  const lines = body.split("\n");
  const heads = partHeads(body);
  if (!heads.length) return [{ part: null, body }];
  return heads.map(({ part, line }, i) => ({
    part,
    body: lines.slice(line + 1, heads[i + 1]?.line).join("\n").replace(/^\n+|\n+$/g, ""),
  }));
}

/** `writtenBody` undone, for an answer handed back to its boxes. */
export function writtenDrafts(body: string, parts: readonly string[]): string[] {
  const sections = writtenSections(body);
  if (!parts.length) return body ? [body] : [];
  const drafts = parts.map((part) => sections.find((s) => s.part === part)?.body ?? "");
  // Words with no heading of these parts go into the first.
  if (body && sections[0].part === null) drafts[0] = body;
  return drafts;
}

/** The letters of the parts `body` is headed with, for an answer whose
 *  question is not at hand. */
export const headedParts = (body: string) => partHeads(body).map((h) => h.part);

/** A written answer's code box with `language` as its tag. */
export const withLanguage = (draft: string, language: string) => {
  const code = readCode(draft);
  return code ? writeCode(language, code.code) : draft;
};

/** Whether any of a message's lines open a code block. */
export const holdsCode = (message: string) => codeSegments(message).some((s) => s.kind === "code");

/** What the panel holds for the open question while it is unsent: kept per
 *  composer (`draftStore.tutorPicks`). */
export interface TutorPick {
  id: string;
  /** The question's `since`; null matches any question with `id` (one still
   *  streaming, or handed back by a rewind). */
  question: string | null;
  pick: number | null;
  sure: number | null;
  /** Null until the student opens or hides it. */
  open: boolean | null;
  /** A written question's Answer / Ask switch; unset is Answer. */
  tab?: AnswerTab | null;
  /** A written answer's boxes, a draft per part (`writtenBody`). */
  written?: string[];
}

/** Which a written question's box holds: the answer, or an ordinary message. */
export type AnswerTab = "answer" | "ask";

/** What `stored` holds for this question; nothing where it was another's. */
export function pickFor(stored: TutorPick | undefined, question: { id: string; since: string }): TutorPick {
  if (stored && stored.id === question.id && (stored.question === null || stored.question === question.since)) return stored;
  return { id: question.id, question: question.since, pick: null, sure: null, open: null };
}

/** A check follows a lesson, so it arrives closed for the student to read
 *  first; every other question arrives open. */
export const arrivesOpen = (kind: QuestionKind) => kind !== "check";

/** A prediction is not graded, so it is never asked how sure. */
export const asksSure = (kind: QuestionKind) => kind !== "prediction";

/** The panel's own answers to a question of this kind. */
export const answerWords = (kind: QuestionKind): readonly AnswerWord[] =>
  kind === "practice" ? ["hint", "solution"] : ["unknown"];

/** The tab to keep when words are typed in the plain box under a written
 *  question, or null to leave it: shown words never move to the hidden tab. */
export function tabForTyping(flow: { locked: string | null; tab: AnswerTab | null }, typed: string): AnswerTab | null {
  if (isBlankDraft(typed) || (!flow.locked && flow.tab !== null)) return null;
  return flow.tab === "ask" ? null : "ask";
}

/** Why the panel takes no answer now, or null. `held`: a request's tray is
 *  up. A queued message would go out before this one. */
export function answerLock(i: {
  held: "approval" | "question" | null;
  running: boolean;
  queued: boolean;
  sending: boolean;
}): string | null {
  if (i.held === "approval") return "Answer the request below first";
  if (i.held === "question") return "Answer the agent's question below first";
  if (i.running) return "Waiting for the tutor";
  if (i.queued) return "Send or remove the waiting messages first";
  return i.sending ? "Sending…" : null;
}

/** What a picked option, or a written answer, still needs before it can be
 *  sent, or null. A written question's boxes take whatever is typed, so its
 *  missing How sure also names the way out: Ask sends the words as a message. */
export function answerNeeds(i: { kind: QuestionKind; sure: number | null; thought: boolean; written?: boolean }): string | null {
  if (asksSure(i.kind) && i.sure == null) {
    return i.written ? "Set how sure you are, or use Ask to send a message" : "Set how sure you are";
  }
  return i.thought ? null : i.written ? "Write your answer in the box" : "Write your thinking in the box";
}

/** Whether the panel takes this question. A question asked while the chat was
 *  in Learn or Practice leaves it once the student switches to Chat; one from
 *  a session the skill started in Chat stays. `asked`: the mode its run
 *  carried, undefined while unread. */
export function dockable(mode: TutorMode, asked: TutorMode | null | undefined): boolean {
  if (mode !== "chat") return true;
  return asked !== undefined && asked !== "learn" && asked !== "practice";
}
