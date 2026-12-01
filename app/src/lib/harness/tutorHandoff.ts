/**
 * "Practice this" on an ended lesson: the words that ask for practice in the
 * same chat, and the new chat that starts in Practice with the lesson's notes
 * as pasted text. Pure; docs/harness.md, "Practising an ended lesson".
 */
import { withPastedText } from "./attachments";
import type { SendOptions } from "./commands";
import { supersededAttempts, tutorFences, type SideQuestion, type TutorFold } from "./tutorCards";
import { countRows, stepGroups } from "./tutorPanel";
import { parseSession, type TutorSession } from "./tutorSession";
import { readTutorTypes, sentTypes } from "./tutorTypes";
import type { ChatSources, HarnessItem, HarnessRun, HarnessThread } from "./types";

export const PRACTICE_HERE = "Give me practice on what this lesson covered.";

const PRACTICE_NEW =
  "Give me practice on what my last lesson covered. Its notes are below: take targets from the weak spots and missed questions first.";

/** The most of the lesson's own explanations the notes carry, in characters. */
const TAUGHT = 12_000;

const MISSED: Partial<Record<string, string>> = {
  incorrect: "incorrect",
  partly: "partly correct",
  unknown: "didn't know",
  shown: "solution shown",
};

const KIND = { probe: "Before the lesson", prediction: "Prediction", check: "Check", practice: "Practice" };

const list = (heading: string, lines: string[]) => (lines.length ? [heading, ...lines].join("\n") : null);

/** One missed question: what was asked, what they said and what is right. */
function missed({ question, result, correct, why }: SideQuestion, n: number): string {
  const option = (pick: number | null | undefined) => (pick == null ? null : (question.options[pick - 1] ?? null));
  const theirs = option(result?.pick) ?? (result?.thinking.trim() || null);
  const right = option(correct);
  return [
    `${n}. ${KIND[question.kind]}, ${MISSED[result!.verdict]}: ${question.stem}`,
    question.options.length > 0 && `Options: ${question.options.join(" | ")}`,
    theirs && `Their answer: ${theirs}${result?.sure == null ? "" : ` (${result.sure}% sure)`}`,
    right && `Correct answer: ${right}`,
    why && `Why: ${why.trim()}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The prose of the replies that taught, newest kept where it is too long. */
function taught(rows: HarnessItem[], superseded: ReadonlySet<number>): string | null {
  const replies = rows.flatMap((item) => {
    if (item.kind !== "assistant" || (item.attempt_id != null && superseded.has(item.attempt_id))) return [];
    const text = item.content ?? "";
    const fences = tutorFences(text);
    const stage = fences.flatMap((f) => (f.name === "session" ? (parseSession(f.source)?.stage ?? []) : [])).pop();
    if (stage !== "teach") return [];
    const prose = fences.reduceRight((rest, f) => rest.slice(0, f.start) + rest.slice(f.end), text);
    return prose.replace(/\n{3,}/g, "\n\n").trim() || [];
  });
  const kept: string[] = [];
  let room = TAUGHT;
  for (const reply of replies.reverse()) {
    if (kept.length && reply.length > room) break;
    kept.unshift(reply.slice(0, TAUGHT));
    room -= reply.length;
  }
  if (!kept.length) return null;
  if (kept.length < replies.length) kept.unshift("(Earlier explanations left out.)");
  return ["What was taught", ...kept].join("\n\n");
}

function writeNotes(session: TutorSession, questions: SideQuestion[], teaching: string | null, title: string): string {
  const steps = stepGroups(session.map).map((g) => `- ${g.heading}: ${g.nodes.map((n) => n.label).join("; ")}`);
  const counts = countRows(session.counts).map(({ label, n }) => `- ${label}: ${n}`);
  return [
    `Lesson notes from the chat "${title}".`,
    session.goal && `Goal: ${session.goal}`,
    list("Steps", steps),
    list("Results", counts),
    list("Weak spots", session.weak.map((weak) => `- ${weak}`)),
    questions.length > 0 && ["Missed questions", ...questions.map((q, i) => missed(q, i + 1))].join("\n\n"),
    teaching,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The notes of the chat's latest session once it is an ended lesson, else
 *  null. `items` are the rows the fold was read from. */
export function lessonNotes(
  fold: TutorFold,
  items: HarnessItem[],
  title: string,
  runs: Record<number, HarnessRun> = {},
): string | null {
  const card = fold.summaryCard == null ? undefined : fold.blocks.get(fold.summaryCard);
  if (card?.draw !== "summary" || card.summary.mode === "practice") return null;
  const { summary, from, to } = card;
  const rows = items.filter((item) => item.id >= from && item.id < to);
  const questions = [...fold.sides.values()].filter(
    (q) =>
      q.anchor >= from &&
      q.anchor < to &&
      !q.faulty &&
      q.question.kind !== "prediction" &&
      !!MISSED[q.result?.verdict ?? ""],
  );
  return writeNotes(summary, questions, taught(rows, supersededAttempts(items, runs)), title);
}

/** The first message of a new chat practising a lesson, and what it starts
 *  with: the lesson chat's subject, question types, permissions and sources. */
export function practiceChatStart(
  thread: Pick<HarnessThread, "subject_id" | "permission_mode" | "tutor_types">,
  sources: ChatSources | undefined,
  lesson: string,
): { text: string; options: SendOptions } {
  const types = sentTypes(readTutorTypes(thread.tutor_types));
  return {
    text: withPastedText(PRACTICE_NEW, [lesson]),
    options: {
      chatScope: thread.subject_id ?? "general",
      startTutorMode: "practice",
      ...(types && { startTutorTypes: types }),
      ...(thread.permission_mode && { startMode: thread.permission_mode }),
      ...(sources && { startSources: sources }),
    },
  };
}
