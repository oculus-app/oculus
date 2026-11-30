import { describe, expect, test } from "bun:test";
import { splitPastedText } from "@/lib/harness/attachments";
import { foldTutor } from "@/lib/harness/tutorCards";
import { lessonNotes, practiceChatStart, PRACTICE_HERE } from "@/lib/harness/tutorHandoff";
import type { HarnessItem, HarnessThread } from "@/lib/harness/types";

const session = (stage: string, mode = "learn", notes = "") =>
  `~~~tutor-session\nmode: ${mode}\nstage: ${stage}\ngoal: Solve linear ODEs\n---\n${notes}\n~~~`;
const route = (...statuses: string[]) =>
  [
    "~~~tutor-map",
    "---",
    ...["Standard form", "Product rule", "Integrating factor", "Full solve"].map(
      (label, i) => `n${i + 1} [${statuses[i] ?? "todo"}] ${label}`,
    ),
    "n1 --> n2",
    "n2 --> n3",
    "n3 --> n4",
    "~~~",
  ].join("\n");
const ask = (id: string, kind: string, stem: string) =>
  `~~~tutor-question\nid: ${id}\nkind: ${kind}\ntype: choice\n---\n${stem}\n\n- Alpha\n- Beta\n~~~`;
const grade = (id: string, verdict: string, extra = "") => `~~~tutor-result\nid: ${id}\nverdict: ${verdict}\n${extra}---\n~~~`;
const why = (id: string, body: string) => `~~~tutor-why\nid: ${id}\n---\n${body}\n~~~`;

let next = 0;
const row = (kind: "assistant" | "user", ...parts: string[]): HarnessItem => ({
  id: ++next,
  thread_id: 1,
  kind,
  ref_id: null,
  content: parts.join("\n\n"),
  meta: null,
  created_at: "2026-11-30 10:00:00",
  run_id: next,
});

function lesson(): HarnessItem[] {
  next = 0;
  return [
    row("assistant", session("probe"), ask("q1", "probe", "What does the factor do?")),
    row("user", "Answer to q1: I don't know"),
    row("assistant", session("plan"), grade("q1", "unknown", "correct: 2\n"), why("q1", "It makes a product derivative."), route(), "Start with this?"),
    row("user", "Start lesson"),
    row("assistant", session("teach"), ask("q2", "prediction", "Guess the form"), "Make a guess."),
    row("user", "Answer to q2: option 1"),
    row("assistant", session("teach"), grade("q2", "incorrect", "pick: 1\ncorrect: 2\n"), "Move every y term to the left.", ask("q3", "check", "What is P?")),
    row("user", "Answer to q3: option 1"),
    row("assistant", session("teach"), grade("q3", "incorrect", "pick: 1\nsure: 90\ncorrect: 2\n"), why("q3", "The sign changes."), "Watch the sign.", route("passed", "skipped", "told")),
    row("user", "End the session"),
    row("assistant", session("ended", "learn", "Signs when moving terms"), route("passed", "skipped", "told", "skipped"), "Done."),
  ];
}

describe("what Practice this carries", () => {
  const items = lesson();
  const notes = lessonNotes(foldTutor(items), items, "Integrating factors")!;

  test("the goal, how each step went, the counts and the weak spots", () => {
    expect(notes).toContain('Lesson notes from the chat "Integrating factors"');
    expect(notes).toContain("Goal: Solve linear ODEs");
    expect(notes).toContain("- Passed: Standard form");
    expect(notes).toContain("- Told, not checked: Integrating factor");
    expect(notes).toContain("- Skipped: Product rule; Full solve");
    expect(notes).toContain("- Incorrect: 1");
    expect(notes).toContain("- Signs when moving terms");
  });

  test("each missed question with their answer, the right one and why", () => {
    expect(notes).toContain("Before the lesson, didn't know: What does the factor do?");
    expect(notes).toContain("Check, incorrect: What is P?");
    expect(notes).toContain("Their answer: Alpha (90% sure)");
    expect(notes).toContain("Correct answer: Beta");
    expect(notes).toContain("Why: The sign changes.");
  });

  test("a prediction is not a mistake", () => {
    expect(notes).not.toContain("Guess the form");
  });

  test("what was taught, without the app's blocks", () => {
    expect(notes).toContain("Move every y term to the left.");
    expect(notes).toContain("Watch the sign.");
    expect(notes).not.toContain("~~~tutor");
  });

  test("nothing before a session has ended, or after a practice one", () => {
    expect(lessonNotes(foldTutor(items.slice(0, 5)), items.slice(0, 5), "x")).toBeNull();
    next = 0;
    const drill = [row("assistant", session("ended", "practice"))];
    expect(lessonNotes(foldTutor(drill), drill, "x")).toBeNull();
  });

  test("only the latest lesson's rows are told", () => {
    const both = [
      ...lesson(),
      row("assistant", session("teach"), "Second lesson's words.", ask("q9", "check", "Second question?")),
      row("user", "Answer to q9: I don't know"),
      row("assistant", session("ended"), grade("q9", "unknown", "correct: 1\n")),
    ];
    const second = lessonNotes(foldTutor(both), both, "x")!;
    expect(second).toContain("Second lesson's words.");
    expect(second).toContain("Second question?");
    expect(second).not.toContain("Watch the sign.");
    expect(second).not.toContain("What is P?");
  });

  test("a long lesson keeps its latest teaching and says some is left out", () => {
    next = 0;
    const long = [
      row("assistant", session("teach"), `FIRST ${"a ".repeat(5000)}`),
      row("assistant", session("teach"), `LAST ${"b ".repeat(5000)}`),
      row("assistant", session("ended")),
    ];
    const cut = lessonNotes(foldTutor(long), long, "x")!;
    expect(cut).toContain("LAST");
    expect(cut).not.toContain("FIRST");
    expect(cut).toContain("(Earlier explanations left out.)");
  });
});

describe("the new practice chat", () => {
  const thread = { subject_id: 7, permission_mode: "auto", tutor_types: "choice,numeric" } as HarnessThread;
  const sources = { setting: "focus" as const, items: [] };

  test("starts in Practice with the lesson chat's subject, types, permissions and sources", () => {
    const { text, options } = practiceChatStart(thread, sources, "Notes\n\nmore");
    expect(options).toEqual({
      chatScope: 7,
      startTutorMode: "practice",
      startTutorTypes: ["choice", "numeric"],
      startMode: "auto",
      startSources: sources,
    });
    const sent = splitPastedText(text);
    expect(sent.pasted).toEqual(["Notes\n\nmore"]);
    expect(sent.text).toContain("Give me practice on what my last lesson covered.");
  });

  test("a General chat with Suggested types sends neither a subject nor types", () => {
    const { options } = practiceChatStart({ subject_id: null, tutor_types: null } as HarnessThread, undefined, "n");
    expect(options).toEqual({ chatScope: "general", startTutorMode: "practice" });
  });

  test("the same chat is asked in words", () => {
    expect(PRACTICE_HERE).toBe("Give me practice on what this lesson covered.");
  });
});
