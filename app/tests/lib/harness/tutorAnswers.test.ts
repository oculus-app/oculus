import { describe, expect, test } from "bun:test";
import { pastedBlock, splitPastedText } from "@/lib/harness/attachments";
import { recallablePrompt } from "@/lib/harness/promptHistory";
import {
  answerLock,
  answerMessage,
  answerNeeds,
  answerWords,
  arrivesOpen,
  asksSure,
  dockable,
  parseAnswer,
  pickFor,
  type AnswerMessage,
} from "@/lib/harness/tutorAnswers";

const option = (patch: Partial<AnswerMessage> = {}): AnswerMessage => ({
  id: "q3",
  said: { kind: "option", pick: 1, text: "Nothing can be concluded" },
  sure: 70,
  thinking: "The two bounds are different.",
  ...patch,
});

describe("the answer message", () => {
  test("says the option, how sure and the thinking, a line each", () => {
    expect(answerMessage(option())).toBe(
      'Answer to q3: option 1, "Nothing can be concluded"\nHow sure: 70\nThe two bounds are different.',
    );
  });

  test("a prediction has no How sure line, and the panel's words stand alone", () => {
    expect(answerMessage(option({ sure: null, thinking: "Both." }))).toBe(
      'Answer to q3: option 1, "Nothing can be concluded"\nBoth.',
    );
    const word = (kind: "unknown" | "hint" | "solution") => answerMessage({ id: "q3", said: { kind }, sure: null, thinking: "" });
    expect([word("unknown"), word("hint"), word("solution")]).toEqual([
      "Answer to q3: I don't know",
      "Answer to q3: hint",
      "Answer to q3: show the solution",
    ]);
  });

  test("reads back what it wrote", () => {
    for (const sent of [
      option(),
      option({ sure: null, thinking: "one\n\ntwo\nHow sure: not this line" }),
      option({ sure: 0, thinking: "" }),
      option({ sure: 100, said: { kind: "option", pick: 12, text: 'The "limit" is $\\frac{7}{2}$' } }),
      { id: "q1", said: { kind: "solution" }, sure: null, thinking: "" } as AnswerMessage,
    ]) {
      expect(parseAnswer(answerMessage(sent))).toEqual(sent);
    }
  });

  test("an option written over several lines is sent as one", () => {
    const message = answerMessage(option({ said: { kind: "option", pick: 2, text: "first\n  half" }, thinking: "x" }));
    expect(message.split("\n")[0]).toBe('Answer to q3: option 2, "first half"');
  });

  test("a pasted card as the thinking is still a pasted card", () => {
    const thinking = pastedBlock("def f():\n    return 1");
    const read = parseAnswer(answerMessage(option({ thinking })))!;
    expect(splitPastedText(read.thinking).pasted).toEqual(["def f():\n    return 1"]);
    const raw = answerMessage(option({ thinking }));
    expect(splitPastedText(raw).pasted).toHaveLength(1);
  });

  test.each([
    "Answer to the question: it is three",
    "Answer to q3: option one",
    "Answer to q3: hint please",
    "I think the answer to q3: hint",
    "",
  ])("%p is an ordinary message", (message) => {
    expect(parseAnswer(message)).toBeNull();
  });

  test("ArrowUp recalls the thinking alone", () => {
    expect(recallablePrompt(answerMessage(option()))).toBe("The two bounds are different.");
    expect(recallablePrompt("Answer to q3: hint")).toBe("");
  });
});

describe("the panel's rules", () => {
  test("a check arrives closed and every other kind open", () => {
    expect((["probe", "prediction", "check", "practice"] as const).map(arrivesOpen)).toEqual([true, true, false, true]);
  });

  test("a prediction is not asked how sure; Practice offers Hint and the solution", () => {
    expect(asksSure("prediction")).toBe(false);
    expect(asksSure("probe")).toBe(true);
    expect(answerWords("practice")).toEqual(["hint", "solution"]);
    expect(answerWords("check")).toEqual(["unknown"]);
    expect(answerWords("prediction")).toEqual(["unknown"]);
  });

  test("an answer needs How sure, then thinking", () => {
    expect(answerNeeds({ kind: "check", sure: null, thought: false })).toBe("Set how sure you are");
    expect(answerNeeds({ kind: "check", sure: 0, thought: false })).toBe("Write your thinking in the box");
    expect(answerNeeds({ kind: "check", sure: 0, thought: true })).toBeNull();
    expect(answerNeeds({ kind: "prediction", sure: null, thought: true })).toBeNull();
    // A written question's boxes take any words, so the way out is named too.
    expect(answerNeeds({ kind: "check", sure: null, thought: true, written: true })).toBe(
      "Set how sure you are, or use Ask to send a message",
    );
    expect(answerNeeds({ kind: "check", sure: 0, thought: false, written: true })).toBe("Write your answer in the box");
  });

  test("a request, a run, a waiting message and a send each lock it", () => {
    const free = { held: null, running: false, queued: false, sending: false } as const;
    expect(answerLock(free)).toBeNull();
    expect(answerLock({ ...free, held: "approval", running: true })).toBe("Answer the request below first");
    expect(answerLock({ ...free, held: "question" })).toBe("Answer the agent's question below first");
    expect(answerLock({ ...free, running: true, queued: true })).toBe("Waiting for the tutor");
    expect(answerLock({ ...free, queued: true })).toBe("Send or remove the waiting messages first");
    expect(answerLock({ ...free, sending: true })).toBe("Sending…");
  });

  test("a question leaves the panel once its chat is switched back to Chat", () => {
    expect(dockable("learn", undefined)).toBe(true);
    expect(dockable("practice", "learn")).toBe(true);
    expect(dockable("chat", "learn")).toBe(false);
    expect(dockable("chat", "practice")).toBe(false);
    // A session the skill started in Chat, or a run that recorded no mode.
    expect(dockable("chat", "chat")).toBe(true);
    expect(dockable("chat", null)).toBe(true);
    // Unread: nothing flashes in.
    expect(dockable("chat", undefined)).toBe(false);
  });

  test("a pick belongs to one question, even where its id is used again", () => {
    const stored = { id: "q1", question: "4:0", pick: 2, sure: 40, open: true };
    expect(pickFor(stored, { id: "q1", since: "4:0" })).toBe(stored);
    expect(pickFor(stored, { id: "q1", since: "9:0" })).toEqual({ id: "q1", question: "9:0", pick: null, sure: null, open: null });
    expect(pickFor(stored, { id: "q2", since: "4:0" }).pick).toBeNull();
    // Handed back by a rewind, or made while the question streamed.
    expect(pickFor({ ...stored, question: null }, { id: "q1", since: "9:0" }).pick).toBe(2);
  });
});
