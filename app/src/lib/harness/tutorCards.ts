/**
 * The tutor's question and types cards. In a Learn or Practice chat the tutor
 * writes `~~~tutor-*` blocks in its replies; the cards, and the session they
 * belong to (`tutorSession.ts`), are built by reading a thread's rows in
 * order, the student's messages that answer them with them, so nothing is
 * stored and a rewind takes a card away with its rows. Pure, so anything
 * holding the rows can ask. docs/harness.md, "Tutor questions are cards".
 */
import { fenceFor, scanMarkdownFences } from "@/lib/markdown/fences";
import { splitAttachments, splitPastedText, withAttachments } from "./attachments";
import { parseAnswer, type AnswerMessage } from "./tutorAnswers";
import { oneOf, readBlock, sameId } from "./tutorBlocks";
import { parseWithdraw } from "./tutorSide";
import { orderTypes, parseTypesReply, TUTOR_TYPES, type TutorType, type TypesReply } from "./tutorTypes";
import {
  followSession,
  noCounts,
  parseMap,
  parseSession,
  type LessonMapData,
  type SessionReply,
  type TutorSession,
} from "./tutorSession";
import type { HarnessItem, HarnessRun } from "./types";

export { readBlock };

const KINDS = ["probe", "prediction", "check", "practice"] as const;
export type QuestionKind = (typeof KINDS)[number];

const VERDICTS = ["correct", "incorrect", "partly", "unknown", "shown", "withdrawn"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** One `tutor-*` fence of a reply, in order. `source` is what is between its
 *  opening and closing lines. */
export interface TutorFence {
  name: string;
  source: string;
  closed: boolean;
  start: number;
  end: number;
}

export interface QuestionBlock {
  id: string;
  kind: QuestionKind;
  type: TutorType;
  stem: string;
  /** Multiple choice only; a written question has none. */
  options: string[];
  /** A multi-part question's part letters, in order; otherwise none. */
  parts: string[];
  /** The language a code question names, or empty. */
  language: string;
}

/** Marks for a written answer, in all and for each part the result names. */
export interface Marks {
  got: number;
  of: number;
  parts: { part: string; got: number; of: number }[];
}

/** `pick` and `correct` are option numbers from 1. */
export interface ResultBlock {
  id: string;
  verdict: Verdict;
  pick: number | null;
  sure: number | null;
  correct: number | null;
  /** A partly correct answer that solves its practice problem. */
  solved: boolean;
  /** Null where none are given or they cannot be read. */
  marks: Marks | null;
  /** The student's thinking, or a written question's answer. */
  thinking: string;
}

export interface WhyBlock {
  id: string;
  body: string;
}

export interface TypesBlock {
  types: TutorType[];
  why: string;
}

/** A proposal of question types. It waits for the student until their Use
 *  these or Keep current message answers it, a later run's proposal replaces
 *  it, or a later run poses a question. */
export interface TypesCardView extends TypesBlock {
  state: "waiting" | "passed" | TypesReply;
}

/** A question and the block that last wrote it. Ids can be reused, so `key`,
 *  not `id`, says which block this is, and `since`, its first block's key,
 *  which question, however often it is written again. */
export interface TutorQuestion extends QuestionBlock {
  key: string;
  row: number;
  since: string;
  /** The run whose reply wrote that block. */
  run: number | null;
}

export type CardResult = Pick<ResultBlock, "verdict" | "pick" | "sure" | "marks" | "thinking"> & {
  /** `thinking` is the student's own written answer, to draw as typed. */
  asTyped: boolean;
};

export type CardWhy = { state: "open"; body: string } | { state: "locked"; until: "probe" | "practice" } | null;

export interface CardView {
  question: TutorQuestion;
  /** Null while the card is the unanswered question. */
  result: CardResult | null;
  /** The option to tick, once the app may show it. */
  correct: number | null;
  why: CardWhy;
}

/** A finished question, as its side window reads it. */
export interface SideQuestion {
  /** The question's `since`, which names it. */
  since: string;
  /** The row of its first block, which with its id names its saved chat. */
  anchor: number;
  question: TutorQuestion;
  /** As the card of the answer that finished it shows it. */
  result: CardResult | null;
  correct: number | null;
  why: string | null;
  /** The student withdrew it as faulty. */
  faulty: boolean;
  /** It may be withdrawn: no newer question has its id, so a message naming
   *  it still means it, and it is not withdrawn already. */
  withdrawable: boolean;
}

/** What one block draws: its card, the line a withdrawn question leaves, its
 *  lesson map with the block's source, an ended session's summary, a types
 *  card, nothing (another block shows what it says, or the app shows it
 *  elsewhere), or its source (a block the app cannot read). */
export type Drawn =
  | { draw: "card"; card: CardView }
  | { draw: "withdrawn"; question: TutorQuestion }
  | { draw: "map"; map: LessonMapData; source: string }
  /** `from` and `to` are the row ids its session ran between, `to` excluded. */
  | { draw: "summary"; summary: TutorSession; from: number; to: number }
  | { draw: "types"; proposal: TypesCardView }
  | { draw: "none" }
  | { draw: "source" };

export interface TutorFold {
  /** By `blockKey`. A superseded attempt's blocks have no entry. */
  blocks: ReadonlyMap<string, Drawn>;
  /** The rows with at least one block that draws something. */
  rows: ReadonlySet<number>;
  /** The question waiting for an answer: the newest one, while unfinished
   *  and, outside Practice, not answered by a message whose run completed. */
  open: TutorQuestion | null;
  /** The chat's latest session, null before any block tells one. */
  session: TutorSession | null;
  /** The run of that session's latest block. */
  sessionRun: number | null;
  /** The map block the student agrees a plan under, while it is at `plan`. */
  planMap: string | null;
  /** The latest session's summary card, once it has ended. */
  summaryCard: string | null;
  /** A types card waits for the student, so no help is asked for. */
  typesWaiting: boolean;
  /** By `since`, the questions that have a side window: each finished one,
   *  a probe's only once the probe has ended. */
  sides: ReadonlyMap<string, SideQuestion>;
}

export const EMPTY_TUTOR_FOLD: TutorFold = {
  blocks: new Map(),
  rows: new Set(),
  open: null,
  session: null,
  sessionRun: null,
  planMap: null,
  summaryCard: null,
  typesWaiting: false,
  sides: new Map(),
};

/** A block's place: its row, and its index among that reply's tutor fences. */
export const blockKey = (row: number, index: number) => `${row}:${index}`;

const OPENING = /^(`{3,}|~{3,})/;
const CLOSING = /^[ \t]{0,3}(`{3,}|~{3,})[ \t\r]*$/;

export function tutorFences(text: string): TutorFence[] {
  if (!text.includes("tutor-")) return [];
  const out: TutorFence[] = [];
  for (const { lang, start, end } of scanMarkdownFences(text)) {
    if (!lang.startsWith("tutor-")) continue;
    const lines = text.slice(start, end).split("\n");
    const opening = OPENING.exec(lines[0])?.[1] ?? "";
    const closing = lines.length > 1 ? CLOSING.exec(lines[lines.length - 1])?.[1] : undefined;
    const closed = !!closing && closing[0] === opening[0] && closing.length >= opening.length;
    const source = lines.slice(1, closed ? -1 : undefined).join("\n").replace(/\r/g, "");
    out.push({ name: lang.slice("tutor-".length), source, closed, start, end });
  }
  return out;
}

/** Whether a reply may hold a card block: a superset of what `tutorFences`
 *  finds, cheap enough for every row on every rebuild. */
export const mayHoldTutorBlock = (text: string | null | undefined) =>
  !!text && /(?:`{3,}|~{3,})[ \t]*tutor-/.test(text);

/** `text` without its tutor blocks, for a line that shows a reply as prose. */
export function stripTutorBlocks(text: string): string {
  const fences = tutorFences(text);
  if (!fences.length) return text;
  let out = "";
  let at = 0;
  for (const f of fences) {
    out += text.slice(at, f.start) + " ";
    at = f.end;
  }
  return out + text.slice(at);
}

/** The stem of the last question block `text` holds, or "". */
export function newestQuestionStem(text: string): string {
  const asked = tutorFences(text).filter((f) => f.name === "question" && f.closed);
  return asked.length ? (parseQuestion(asked[asked.length - 1].source)?.stem ?? "") : "";
}

/** A streaming reply's tutor blocks that have closed, as a reply of their own
 *  with the same block indices. It changes only when a block closes. */
export function closedTutorBlocks(text: string): string {
  const fences = tutorFences(text);
  return fences
    .filter((f, i) => f.closed || i < fences.length - 1)
    .map((f) => {
      if (!f.closed) return "~~~tutor-unread\n~~~";
      const fence = fenceFor(f.source, "~");
      return `${fence}tutor-${f.name}\n${f.source}\n${fence}`;
    })
    .join("\n\n");
}

const OPTION = /^[-*][ \t]+(.*\S)/;

/** The list a question's body ends with, and the text above it. A list that
 *  is spaced out is read only when no tight one is there. */
function splitOptions(body: string): { stem: string; options: string[] } {
  const lines = body.split("\n");
  const walk = (spaced: boolean) => {
    const options: string[] = [];
    let wrapped: string[] = [];
    let from = lines.length;
    for (let i = lines.length - 1; i >= 0; i--) {
      const option = OPTION.exec(lines[i]);
      if (option) {
        options.unshift([option[1], ...wrapped].join(" "));
        wrapped = [];
        from = i;
      } else if (/^[ \t]+[^ \t`~]/.test(lines[i])) wrapped.unshift(lines[i].trim());
      else if (!(spaced && !lines[i].trim())) break;
    }
    return { stem: lines.slice(0, from).join("\n").trim(), options };
  };
  const tight = walk(false);
  return tight.options.length >= 2 ? tight : walk(true);
}

export const isWritten = (question: Pick<QuestionBlock, "type">) => question.type !== "choice";

/** `parts: a, b, c`; none where any of it cannot be read. */
function partLetters(value: string | undefined): string[] {
  const parts = (value ?? "").split(",").map((p) => p.replace(/[()\s]/g, "").toLowerCase()).filter(Boolean);
  const rising = parts.every((p, i) => /^[a-z]$/.test(p) && (i === 0 || p > parts[i - 1]));
  return rising ? parts : [];
}

/** A written question's body is all stem, lists included. */
export function parseQuestion(source: string): QuestionBlock | null {
  const { fields, body } = readBlock(source);
  const kind = oneOf(KINDS, fields.kind);
  const type = oneOf(TUTOR_TYPES.map((t) => t.type), fields.type);
  if (!fields.id || !kind || !type) return null;
  const head = { id: fields.id, kind, type };
  if (type === "choice") {
    const { stem, options } = splitOptions(body);
    return stem && options.length >= 2 ? { ...head, stem, options, parts: [], language: "" } : null;
  }
  const stem = body.trim();
  const parts = type === "multipart" ? partLetters(fields.parts) : [];
  const language = type === "code" ? (/^[\w+#.-]+$/.exec(fields.language ?? "")?.[0] ?? "") : "";
  return stem ? { ...head, stem, options: [], parts, language: language.toLowerCase() === "none" ? "" : language } : null;
}

const SCORE = /^(\d+(?:\.\d+)?)[ \t]*\/[ \t]*(\d+(?:\.\d+)?)$/;
const PART_SCORE = /^\(?([a-z])\)?[ \t:]+(.+)$/i;

function score(value: string): { got: number; of: number } | null {
  const [, got, of] = SCORE.exec(value.trim()) ?? [];
  return got != null && Number(got) <= Number(of) && Number(of) > 0 ? { got: Number(got), of: Number(of) } : null;
}

/** `2/3`, or per part as `a 1/1, b 0/2`, the total summed. */
export function parseMarks(value: string | undefined): Marks | null {
  if (!value) return null;
  const whole = score(value);
  if (whole) return { ...whole, parts: [] };
  const parts: Marks["parts"] = [];
  for (const entry of value.split(",")) {
    const [, part, rest] = PART_SCORE.exec(entry.trim()) ?? [];
    const marks = rest ? score(rest) : null;
    if (!marks) return null;
    parts.push({ part: part.toLowerCase(), ...marks });
  }
  const sum = (of: (p: Marks["parts"][number]) => number) => Math.round(parts.reduce((n, p) => n + of(p), 0) * 100) / 100;
  return { got: sum((p) => p.got), of: sum((p) => p.of), parts };
}

/** An option number, null where the field says none, undefined where it says
 *  something else. */
function optionNumber(value: string | undefined): number | null | undefined {
  if (!value || value.toLowerCase() === "none") return null;
  return /^[1-9]\d?$/.test(value) ? Number(value) : undefined;
}

/** `written`: the result answers a written question, which has no options, so
 *  whatever `pick` and `correct` say is ignored. */
export function parseResult(source: string, written = false): ResultBlock | null {
  const { fields, body } = readBlock(source);
  const verdict = oneOf(VERDICTS, fields.verdict);
  const pick = written ? null : optionNumber(fields.pick);
  const correct = written ? null : optionNumber(fields.correct);
  if (!fields.id || !verdict || pick === undefined || correct === undefined) return null;
  const sure = /^(100|\d{1,2})[ \t]*%?$/.exec(fields.sure ?? "")?.[1];
  // A model sometimes closes the thinking with a second `---`.
  const thinking = written ? body.trim() : body.replace(/(^|\n)---\s*$/, "").trim();
  return {
    id: fields.id,
    verdict,
    pick,
    correct,
    solved: fields.solved?.toLowerCase() === "yes",
    sure: sure == null ? null : Number(sure),
    marks: written ? parseMarks(fields.marks) : null,
    thinking: thinking.toLowerCase() === "none" ? "" : thinking,
  };
}

export function parseWhy(source: string): WhyBlock | null {
  const { fields, body } = readBlock(source);
  return fields.id && body.trim() ? { id: fields.id, body } : null;
}

/** `types` names one or more of the app's types, comma separated. */
export function parseTypes(source: string): TypesBlock | null {
  const { fields, body } = readBlock(source);
  const named = (fields.types ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
  const types = orderTypes(named);
  const known = named.every((name) => (types as string[]).includes(name));
  return types.length && known ? { types, why: body.trim() } : null;
}

interface Proposed {
  key: string;
  row: number;
  run: number | null;
  card: TypesCardView;
}

interface Answer {
  key: string;
  row: number;
  /** Where its row sits among the rows. */
  at: number;
  run: number | null;
  result: ResultBlock & { asTyped?: boolean };
}

/** An answer message the student sent to a question: its place among the
 *  rows and the run it started. */
interface Sent {
  answer: AnswerMessage;
  at: number;
  run: number | null;
}

interface Asked {
  question: TutorQuestion;
  /** Where its latest block sits among the rows. */
  at: number;
  answers: Answer[];
  sent: Sent[];
  why: string | null;
  /** The student's message withdrew it. */
  faulty: boolean;
  /** A session block past the probe has followed it. */
  probeOver: boolean;
}

/** Whether a result ends a practice problem with its answer: solved, which a
 *  partly correct one says for itself, or shown. */
const settles = ({ verdict, solved }: ResultBlock) =>
  verdict === "correct" || verdict === "shown" || (verdict === "partly" && solved);

/** Practice stays open until it is solved, shown or withdrawn; any other
 *  question closes with its first result. A faulty one is closed. */
function finished(asked: Asked): boolean {
  if (asked.faulty) return true;
  if (asked.question.kind !== "practice") return asked.answers.length > 0;
  return asked.answers.some(({ result }) => settles(result) || result.verdict === "withdrawn");
}

/** A Learn question is answered once a run for a pick or "I don't know"
 *  completes, so a result the tutor forgot never asks it twice. An answer
 *  from before the question was written again does not count. */
function heard(asked: Asked, runs: Record<number, HarnessRun>): boolean {
  if (asked.question.kind === "practice") return false;
  return asked.sent.some(
    ({ answer, at, run }) =>
      at > asked.at &&
      (answer.said.kind === "option" || answer.said.kind === "written" || answer.said.kind === "unknown") &&
      run != null &&
      runs[run]?.status === "completed",
  );
}

/** What a graded card takes from the answer message its result replies to,
 *  over the tutor's copy: null where the message says nothing exact. */
function exactly(
  asked: Asked,
  run: number | null,
): (Pick<ResultBlock, "pick" | "sure" | "thinking"> & { asTyped: boolean }) | null {
  if (run == null) return null;
  const answer = asked.sent.filter((s) => s.run === run && s.answer.said.kind !== "hint").pop()?.answer;
  if (!answer) return null;
  const pick = answer.said.kind === "option" ? answer.said.pick : null;
  if ((pick ?? 0) > asked.question.options.length) return null;
  const asTyped = answer.said.kind === "written";
  // Pasted cards show as code blocks, so their lines survive.
  const { text, pasted } = splitPastedText(answer.thinking);
  // A written answer's pictures stay on its last line, where its card finds them.
  const { text: words, paths } = asTyped ? splitAttachments(text) : { text, paths: [] };
  const blocks = pasted.map((p) => {
    const fence = fenceFor(p);
    return `${fence}\n${p}\n${fence}`;
  });
  const thinking = withAttachments([words, ...blocks].filter(Boolean).join("\n\n"), paths);
  return { pick, sure: answer.sure, thinking, asTyped };
}

const sameQuestion = (a: QuestionBlock, b: QuestionBlock) =>
  a.kind === b.kind &&
  a.type === b.type &&
  a.stem === b.stem &&
  a.options.join("\n") === b.options.join("\n") &&
  a.parts.join() === b.parts.join();

/** The attempts a restart steer replaced: their replies are partial work. */
export function supersededAttempts(items: HarnessItem[], runs: Record<number, HarnessRun>): Set<number> {
  const out = new Set<number>();
  for (const item of items) {
    if (item.kind !== "steer" || item.attempt_id == null || item.run_id == null) continue;
    const active = runs[item.run_id]?.active_attempt_id;
    if (active != null && item.attempt_id !== active) out.add(item.attempt_id);
  }
  return out;
}

function answerView(asked: Asked, { result }: Answer): CardView {
  const practice = asked.question.kind === "practice";
  // A practice problem's key and explanations wait for it to be solved or
  // shown, whatever an earlier reply sent.
  const settled = practice ? asked.answers.find((a) => settles(a.result))?.result : result;
  const withdrawn = asked.answers.some(({ result }) => result.verdict === "withdrawn");
  const gone = practice ? withdrawn : result.verdict === "withdrawn";
  const correct =
    gone || !settled ? null : (settled.correct ?? (settled.verdict === "correct" ? settled.pick : null));
  let why: CardWhy = null;
  if (!gone) {
    if (practice && !settled) why = { state: "locked", until: "practice" };
    else if (asked.why != null) why = { state: "open", body: asked.why };
    else if (asked.question.kind === "probe") why = { state: "locked", until: "probe" };
  }
  const { verdict, pick, sure, marks, thinking, asTyped = false } = result;
  return { question: asked.question, result: { verdict, pick, sure, marks, thinking, asTyped }, correct, why };
}

/** The check and practice questions graded from row `start` up to `end`, each
 *  counted by its latest verdict there; a withdrawn one counts for nothing. */
function countResults(all: Asked[], start: number, end = Infinity) {
  const counts = noCounts();
  for (const { question, answers, faulty } of all) {
    const last = answers.filter((a) => a.at < end).pop();
    if (!last || last.at < start || (question.kind !== "check" && question.kind !== "practice")) continue;
    const { verdict } = last.result;
    if (!faulty && verdict !== "withdrawn" && !answers.some((a) => a.result.verdict === "withdrawn")) counts[verdict]++;
  }
  return counts;
}

/** A finished question as its side window reads it, or null where it has
 *  none yet: a probe's Why stays locked until the probe ends, so its window
 *  waits too. */
function sideOf(asked: Asked, latest: boolean): SideQuestion | null {
  const { question, answers, faulty } = asked;
  const anchor = Number(question.since.slice(0, question.since.indexOf(":")));
  const probing = question.kind === "probe" && asked.why == null && !asked.probeOver;
  // A row still streaming has no id to save a chat under.
  if (!finished(asked) || anchor <= 0 || (probing && !faulty)) return null;
  const answer =
    (question.kind === "practice" ? answers.find((a) => settles(a.result)) : undefined) ?? answers[answers.length - 1];
  const view = answer ? answerView(asked, answer) : null;
  const withdrawn = answers.some((a) => a.result.verdict === "withdrawn");
  return {
    since: question.since,
    anchor,
    question,
    result: view?.result ?? null,
    correct: view?.correct ?? null,
    why: view?.why?.state === "open" ? view.why.body : null,
    faulty,
    withdrawable: latest && !faulty && !withdrawn,
  };
}

/**
 * Reads the rows in order. A result, why block or answer message belongs to
 * the nearest question above it with its id. A question written again (twice
 * around a tool call, or shown again while open) moves to its latest block,
 * and so does a rewritten result.
 */
export function foldTutor(items: HarnessItem[], runs: Record<number, HarnessRun> = {}): TutorFold {
  if (!items.some((i) => i.kind === "assistant" && mayHoldTutorBlock(i.content))) return EMPTY_TUTOR_FOLD;
  const superseded = supersededAttempts(items, runs);
  const blocks = new Map<string, Drawn>();
  const rows = new Set<number>();
  const all: Asked[] = [];
  /** Each id's newest question, by `sameId`. */
  const byId = new Map<string, Asked>();
  const follow = followSession();
  const maps: { key: string; row: number; source: string }[] = [];
  /** Each session block's row, for the one that draws a summary. */
  const sessionRows = new Map<string, number>();
  let newest: Asked | null = null;
  const proposals: Proposed[] = [];
  /** The types card still waiting for the student. */
  let waiting = null as Proposed | null;
  const settle = (state: TypesCardView["state"]) => {
    if (waiting) waiting.card.state = state;
    waiting = null;
  };
  const none = (key: string) => blocks.set(key, { draw: "none" });

  items.forEach((item, at) => {
    const run = item.run_id ?? null;
    if (item.kind === "user" || item.kind === "steer") {
      const answer = parseAnswer(item.content);
      if (answer) byId.get(sameId(answer.id))?.sent.push({ answer, at, run });
      const reply = parseTypesReply(item.content);
      if (reply) settle(reply);
      const faulty = parseWithdraw(item.content);
      if (faulty) {
        const asked = byId.get(faulty);
        if (asked) asked.faulty = true;
      }
      return;
    }
    if (item.kind !== "assistant" || !mayHoldTutorBlock(item.content)) return;
    if (item.attempt_id != null && superseded.has(item.attempt_id)) return;
    const reply: SessionReply = { at, run, sessions: [], maps: [] };
    tutorFences(item.content ?? "").forEach((fence, index) => {
      const key = blockKey(item.id, index);
      const unread = () => {
        blocks.set(key, { draw: "source" });
        rows.add(item.id);
      };
      if (!fence.closed) return unread();
      if (fence.name === "question") {
        const block = parseQuestion(fence.source);
        if (!block) return unread();
        const question = { ...block, key, row: item.id, since: key, run };
        const before = byId.get(sameId(block.id));
        const sameRun = run != null && before?.question.run === run;
        const again =
          !!before &&
          ((sameRun && sameQuestion(before.question, block)) ||
            (!finished(before) && (sameRun || sameQuestion(before.question, block))));
        if (before && again) {
          none(before.question.key);
          before.question = { ...question, since: before.question.since };
          before.at = at;
          newest = before;
        } else {
          newest = { question, at, answers: [], sent: [], why: null, faulty: false, probeOver: false };
          all.push(newest);
          byId.set(sameId(block.id), newest);
          // The session moved on. A question beside its card, in one run, did not.
          if (waiting && (run == null ? waiting.row !== item.id : waiting.run !== run)) settle("passed");
        }
      } else if (fence.name === "result") {
        const to = byId.get(sameId(readBlock(fence.source).fields.id ?? ""));
        const result = parseResult(fence.source, !!to && isWritten(to.question));
        const asked = result && byId.get(sameId(result.id));
        const count = asked?.question.options.length ?? 0;
        if (!result || !asked || (result.pick ?? 0) > count || (result.correct ?? 0) > count) return unread();
        // Withdrawn by the student: the card's line says it all.
        if (asked.faulty) return none(key);
        // Each practice reply is an attempt of its own; anything else has one result.
        const replaced = asked.answers.filter((a) => asked.question.kind !== "practice" || (run != null && a.run === run));
        for (const a of replaced) none(a.key);
        const exact = { ...result, ...exactly(asked, run) };
        asked.answers = [...asked.answers.filter((a) => !replaced.includes(a)), { key, row: item.id, at, run, result: exact }];
      } else if (fence.name === "why") {
        const why = parseWhy(fence.source);
        const asked = why && byId.get(sameId(why.id));
        if (!why || !asked) return unread();
        asked.why = why.body;
        none(key);
      } else if (fence.name === "session") {
        const session = parseSession(fence.source);
        if (!session) return unread();
        reply.sessions.push({ key, block: session });
        if (session.stage !== "probe") for (const asked of all) asked.probeOver = true;
        none(key);
        sessionRows.set(key, item.id);
      } else if (fence.name === "types") {
        const block = parseTypes(fence.source);
        if (!block) return unread();
        // Written again within its run, it moves; the earlier block draws nothing.
        if (waiting && run != null && waiting.run === run) {
          none(waiting.key);
          proposals.splice(proposals.indexOf(waiting), 1);
        } else settle("passed");
        waiting = { key, row: item.id, run, card: { ...block, state: "waiting" } };
        proposals.push(waiting);
      } else if (fence.name === "map") {
        const map = parseMap(fence.source);
        if (!map) return unread();
        reply.maps.push({ key, map });
        maps.push({ key, row: item.id, source: fence.source });
      } else unread();
    });
    follow.read(reply);
  });

  for (const { key, row, source } of maps) {
    const map = follow.maps.get(key);
    if (!map) none(key);
    else {
      blocks.set(key, { draw: "map", map, source });
      rows.add(row);
    }
  }

  const sides = new Map<string, SideQuestion>();
  for (const asked of all) {
    const { question } = asked;
    const side = sideOf(asked, byId.get(sameId(question.id)) === asked);
    if (side) sides.set(question.since, side);
    if (asked.faulty) {
      // One line, where its last card was.
      const at = asked.answers[asked.answers.length - 1] ?? question;
      none(question.key);
      for (const answer of asked.answers) none(answer.key);
      blocks.set(at.key, { draw: "withdrawn", question });
      rows.add(at.row);
      continue;
    }
    if (finished(asked)) none(question.key);
    else {
      blocks.set(question.key, { draw: "card", card: { question, result: null, correct: null, why: null } });
      rows.add(question.row);
    }
    for (const answer of asked.answers) {
      blocks.set(answer.key, { draw: "card", card: answerView(asked, answer) });
      rows.add(answer.row);
    }
  }
  for (const { key, row, card } of proposals) {
    blocks.set(key, { draw: "types", proposal: card });
    rows.add(row);
  }
  for (const { key, start, end, session } of follow.ended()) {
    const summary = { ...session, counts: countResults(all, start, end) };
    blocks.set(key, { draw: "summary", summary, from: items[start].id, to: items[end]?.id ?? Infinity });
    rows.add(sessionRows.get(key)!);
  }
  const last = newest as Asked | null;
  const open = last && !finished(last) && !heard(last, runs) ? last.question : null;
  const told = follow.latest();
  // An open problem's target is not told, whatever the block said.
  const session: TutorSession | null = told && {
    ...told.session,
    ...(open?.kind === "practice" && { target: null }),
    counts: countResults(all, told.start),
  };
  return {
    blocks,
    rows,
    open,
    session,
    sessionRun: told?.run ?? null,
    planMap: session?.stage === "plan" ? told!.drawn : null,
    summaryCard: told?.card ?? null,
    typesWaiting: waiting != null,
    sides,
  };
}

const IN_FLIGHT: readonly string[] = ["preparing", "starting", "running"];

/**
 * Whether the answer panel waits for a reply before it shows `question`: the
 * reply first asking it is still being written, or an answer to it (a pick, a
 * written one, "I don't know" or the solution asked for) is with the tutor. So
 * an answered question leaves at once and the next arrives once, ready to
 * answer. A run that stops or fails brings the question back.
 */
export function waitsOnReply(question: TutorQuestion, items: HarnessItem[], runs: Record<number, HarnessRun> = {}): boolean {
  const flying = (run: number | null | undefined) => run != null && IN_FLIGHT.includes(runs[run]?.status ?? "");
  if (question.key === question.since && flying(question.run)) return true;
  return items.some((item) => {
    if ((item.kind !== "user" && item.kind !== "steer") || item.id <= question.row || !flying(item.run_id)) return false;
    const answer = parseAnswer(item.content);
    return !!answer && sameId(answer.id) === sameId(question.id) && answer.said.kind !== "hint";
  });
}

/**
 * The student's latest answer to the open `question` whose run stopped or
 * failed before the tutor marked it, or null. The panel hands it back.
 */
export function lostAnswer(
  question: TutorQuestion,
  items: HarnessItem[],
  runs: Record<number, HarnessRun> = {},
): { item: number; answer: AnswerMessage } | null {
  for (let i = items.length - 1; i >= 0 && items[i].id > question.row; i--) {
    const item = items[i];
    if (item.kind !== "user" && item.kind !== "steer") continue;
    const answer = parseAnswer(item.content);
    if (!answer || answer.id !== question.id || answer.said.kind === "hint") continue;
    const status = item.run_id == null ? undefined : runs[item.run_id]?.status;
    return status === "failed" || status === "interrupted" ? { item: item.id, answer } : null;
  }
  return null;
}

/** `fold` with the block at `key` drawing nothing: what a surface that shows
 *  that question elsewhere gives its replies. */
export function withoutCard(fold: TutorFold, key: string): TutorFold {
  if (fold.blocks.get(key)?.draw !== "card") return fold;
  const blocks = new Map(fold.blocks).set(key, { draw: "none" });
  const row = Number(key.slice(0, key.lastIndexOf(":")));
  const drawsMore = [...blocks].some(([k, drawn]) => drawn.draw !== "none" && k.startsWith(`${row}:`));
  const rows = drawsMore ? fold.rows : new Set([...fold.rows].filter((r) => r !== row));
  return { ...fold, blocks, rows };
}
