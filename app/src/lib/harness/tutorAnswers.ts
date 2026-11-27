/**
 * Answering a tutor's question from the app: the message the answer panel
 * sends, stored in the thread as written, and the rules for the panel. Pure.
 * docs/harness.md, "The answer panel".
 */
import type { QuestionKind } from "./tutorCards";
import type { TutorMode } from "./types";

/** What an answer says: an option picked, or one of the panel's own words. */
export type AnswerSaid =
  | { kind: "option"; pick: number; text: string }
  | { kind: AnswerWord };

export type AnswerWord = "unknown" | "hint" | "solution";

export interface AnswerMessage {
  /** The question's id. */
  id: string;
  said: AnswerSaid;
  sure: number | null;
  thinking: string;
}

const WORDS: Record<AnswerWord, string> = {
  unknown: "I don't know",
  hint: "hint",
  solution: "show the solution",
};

const HEAD = /^Answer to ([\w-]+): (?:option ([1-9]\d?), "(.*)"|(I don't know|hint|show the solution))[ \t]*(?:\r?\n|$)/;
const SURE = /^How sure: (100|\d{1,2})[ \t]*(?:\r?\n|$)/;

export function answerMessage({ id, said, sure, thinking }: AnswerMessage): string {
  const words = said.kind === "option" ? `option ${said.pick}, "${said.text.replace(/\s+/g, " ").trim()}"` : WORDS[said.kind];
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
    : { kind: (Object.keys(WORDS) as AnswerWord[]).find((k) => WORDS[k] === word)! };
  return { id, said, sure: sure ? Number(sure[1]) : null, thinking: rest.replace(/^\n+/, "").trimEnd() };
}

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
}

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

/** What a picked option still needs before it can be sent, or null. */
export function answerNeeds(i: { kind: QuestionKind; sure: number | null; thought: boolean }): string | null {
  if (asksSure(i.kind) && i.sure == null) return "Set how sure you are";
  return i.thought ? null : "Write your thinking in the box";
}

/** Whether the panel takes this question. A question asked while the chat was
 *  in Learn or Practice leaves it once the student switches to Chat; one from
 *  a session the skill started in Chat stays. `asked`: the mode its run
 *  carried, undefined while unread. */
export function dockable(mode: TutorMode, asked: TutorMode | null | undefined): boolean {
  if (mode !== "chat") return true;
  return asked !== undefined && asked !== "learn" && asked !== "practice";
}
