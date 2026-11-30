/**
 * What the session panel, the header chip and the summary card say of a
 * tutoring session (`tutorSession.ts`). Pure. docs/harness.md, "The session
 * panel".
 */
import { answerMessage, dockable, type AnswerWord } from "./tutorAnswers";
import type { QuestionKind, TutorQuestion } from "./tutorCards";
import {
  COUNTED,
  STATUS_WORD,
  type CountedVerdict,
  type LessonMapData,
  type NodeStatus,
  type ResultCounts,
  type SessionMode,
  type TutorSession,
} from "./tutorSession";
import type { TutorMode } from "./types";

/** A question's kind as the card, answer panel and fallback labels name it. */
export const QUESTION_KIND: Record<QuestionKind, string> = {
  probe: "Warm-up",
  prediction: "Prediction",
  check: "Quick check",
  practice: "Practice",
};

/**
 * Whether the chat has a session to show. In Learn or Practice that is the
 * latest one of that mode, ended or not. In Chat it is only a session the
 * skill is running there, by the dock's rule (`dockable`): switching to Chat
 * closes the panel. `asked`: the mode its latest block's run carried.
 */
export function sessionShows(mode: TutorMode, session: TutorSession | null, asked: TutorMode | null | undefined): boolean {
  if (!session) return false;
  // The other mode's session, until a reply writes this mode's first block.
  if (mode !== "chat") return !session.mode || session.mode === mode;
  return session.stage !== "ended" && dockable(mode, asked);
}

export const sessionMode = (session: TutorSession, mode: TutorMode): SessionMode =>
  session.mode ?? (mode === "practice" ? "practice" : "learn");

const LEARN_STAGE_KEYS = ["probe", "plan", "teach", "close"] as const;
type LearnStageKey = (typeof LEARN_STAGE_KEYS)[number];

const STAGE_LABEL: Record<LearnStageKey, string> = {
  probe: "Warm-up",
  plan: "Plan",
  teach: "Lesson",
  close: "Review",
};

export const LEARN_STAGES = ["Warm-up", "Plan", "Lesson", "Review"] as const;

/** The stage bar's place, null where the session has not said. */
export function stageIndex({ stage }: TutorSession): number | null {
  const at = LEARN_STAGE_KEYS.indexOf(stage as LearnStageKey);
  return at < 0 ? null : at;
}

/** The step being taught: its place among the map's nodes, and its label. */
export function stepOf({ map, step }: TutorSession): { n: number; of: number; label: string } | null {
  const at = map?.nodes.findIndex((node) => node.id === step) ?? -1;
  return at < 0 ? null : { n: at + 1, of: map!.nodes.length, label: map!.nodes[at].label };
}

export interface PracticeProblem {
  number: number | null;
  hints: number | null;
  /** What it tested, once it has ended; null while it is open. */
  target: string | null;
}

/** The practice problem the panel is about. An open practice card is one even
 *  where the block names none, so nothing else is told beside it. */
export function practiceProblem(
  session: TutorSession,
  mode: SessionMode,
  open: TutorQuestion | null,
): PracticeProblem | null {
  if (mode !== "practice" || session.stage === "ended") return null;
  const asked = open?.kind === "practice";
  if (!asked && session.problem == null) return null;
  return { number: session.problem, hints: session.hints, target: asked ? null : session.target };
}

/** The header chip's place in the session, such as "Step 2 of 4". */
export function sessionPlace(session: TutorSession, mode: SessionMode, open: TutorQuestion | null): string {
  if (session.stage === "ended") return "Summary";
  const problem = practiceProblem(session, mode, open);
  if (problem) return problem.number == null ? "Problem" : `Problem ${problem.number}`;
  if (session.stage === "teach") {
    const step = stepOf(session);
    return step ? `Step ${step.n} of ${step.of}` : STAGE_LABEL.teach;
  }
  const stage = session.stage;
  return stage && stage !== "practice" ? STAGE_LABEL[stage] : "";
}

/** Hint or Show solution for the open problem: an answer to its card, or the
 *  plain words where it has none. */
export function problemMessage(kind: Exclude<AnswerWord, "unknown">, open: TutorQuestion | null): string {
  if (open?.kind !== "practice") return kind === "hint" ? "hint" : "show the solution";
  return answerMessage({ id: open.id, said: { kind }, sure: null, thinking: "" });
}

const STEP_GROUPS: { status: NodeStatus; heading: string }[] = [
  { status: "passed", heading: STATUS_WORD.passed },
  { status: "told", heading: STATUS_WORD.told },
  { status: "skipped", heading: STATUS_WORD.skipped },
];

/** The map's settled steps by how each went; a group with none is left out. */
export function stepGroups(map: LessonMapData | null) {
  return STEP_GROUPS.map((group) => ({
    ...group,
    nodes: (map?.nodes ?? []).filter((node) => node.status === group.status),
  })).filter((group) => group.nodes.length);
}

const COUNT_LABEL: Record<CountedVerdict, string> = {
  correct: "Correct",
  partly: "Partly correct",
  incorrect: "Incorrect",
  unknown: "Didn't know",
  shown: "Solution shown",
};

export const countRows = (counts: ResultCounts) =>
  COUNTED.filter((verdict) => counts[verdict] > 0).map((verdict) => ({ label: COUNT_LABEL[verdict], n: counts[verdict] }));
