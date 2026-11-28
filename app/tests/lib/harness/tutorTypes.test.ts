import { describe, expect, test } from "bun:test";
import { blockKey, foldTutor, parseTypes, type TypesCardView } from "@/lib/harness/tutorCards";
import {
  cardTicks,
  KEEP_TYPES_MESSAGE,
  keepMessage,
  orderTypes,
  parseTypesReply,
  readTutorTypes,
  sentTypes,
  toggleType,
  typesLabel,
  typesMessage,
  type TutorType,
} from "@/lib/harness/tutorTypes";
import type { HarnessItem } from "@/lib/harness/types";

describe("the chosen types", () => {
  test("are kept once each, in order, and none is Suggested", () => {
    expect(orderTypes(["code", "choice", "code", "essay"])).toEqual(["choice", "code"]);
    expect(readTutorTypes("numeric,short")).toEqual(["short", "numeric"]);
    expect(readTutorTypes(null)).toEqual([]);
    expect(sentTypes([])).toBeUndefined();
    expect(sentTypes(["code"])).toEqual(["code"]);
  });

  test("unticking the last one is Suggested", () => {
    expect(toggleType([], "code")).toEqual(["code"]);
    expect(toggleType(["code"], "choice")).toEqual(["choice", "code"]);
    expect(toggleType(["code"], "code")).toEqual([]);
  });

  test("a card ticks what is in force after Keep current, not its proposal", () => {
    const proposed: TutorType[] = ["choice", "numeric"];
    const saved: TutorType[] = ["short", "code"];
    expect(cardTicks("waiting", proposed, saved)).toEqual(proposed);
    expect(cardTicks("passed", proposed, saved)).toEqual(proposed);
    expect(cardTicks({ kept: true }, proposed, saved)).toEqual(saved);
    expect(cardTicks({ kept: true, types: ["numeric"] }, proposed, saved)).toEqual(["numeric"]);
    expect(cardTicks({ kept: false, types: ["numeric"] }, proposed, saved)).toEqual(["numeric"]);
  });

  test("are named on the control", () => {
    expect(typesLabel([])).toBe("Suggested");
    expect(typesLabel(["multipart"])).toBe("Multi-part");
    expect(typesLabel(["choice", "numeric", "code"])).toBe("3 types");
  });

  test("come back out of the card's message, and nothing else does", () => {
    const message = typesMessage(["numeric", "choice"]);
    expect(message).toBe("Use these question types: Multiple choice, Numeric");
    expect(parseTypesReply(message)).toEqual({ kept: false, types: ["choice", "numeric"] });
    expect(parseTypesReply(KEEP_TYPES_MESSAGE)).toEqual({ kept: true });
    expect(parseTypesReply(keepMessage(["numeric", "code"]))).toEqual({ kept: true, types: ["numeric", "code"] });
    expect(keepMessage(["code"])).toBe("Keep my current question types: Code");
    for (const typed of [
      "yes, add numeric",
      "Use these question types: essays",
      "Use these question types: Numeric\nand be quick",
      `${KEEP_TYPES_MESSAGE}, but harder`,
    ])
      expect(parseTypesReply(typed)).toBeNull();
  });
});

const offer = (types: string) => `~~~tutor-types\ntypes: ${types}\n---\nThese suit a calculation.\n~~~`;
const ask = (id: string) =>
  `~~~tutor-question\nid: ${id}\nkind: check\ntype: choice\n---\nWhich?\n\n- A\n- B\n~~~`;

function row(id: number, kind: HarnessItem["kind"], run: number, content: string): HarnessItem {
  return { id, thread_id: 1, kind, ref_id: null, content, meta: null, created_at: "2026-11-27 10:00:00", run_id: run };
}

function proposal(items: HarnessItem[], id: number, index = 0): TypesCardView {
  const drawn = foldTutor(items).blocks.get(blockKey(id, index));
  if (drawn?.draw !== "types") throw new Error(`block ${id}:${index} draws ${drawn?.draw ?? "nothing known"}`);
  return drawn.proposal;
}

describe("the types block", () => {
  test("reads its list and its why", () => {
    expect(parseTypes("types: Numeric, choice\n---\nBoth fit.")).toEqual({
      types: ["choice", "numeric"],
      why: "Both fit.",
    });
    expect(parseTypes("types: code")).toEqual({ types: ["code"], why: "" });
  });

  test.each([
    ["no list", "---\nWhy."],
    ["an empty list", "types: \n---\nWhy."],
    ["an unknown type", "types: choice, essay\n---\nWhy."],
  ])("with %s is shown as its source", (_, source) => {
    expect(parseTypes(source)).toBeNull();
    const items = [row(2, "assistant", 1, `~~~tutor-types\n${source}\n~~~`)];
    expect(foldTutor(items).blocks.get(blockKey(2, 0))?.draw).toBe("source");
    expect(foldTutor(items).typesWaiting).toBe(false);
  });

  const asked = row(2, "assistant", 1, offer("choice, numeric"));

  test("waits until the student answers it", () => {
    expect(proposal([asked], 2).state).toBe("waiting");
    expect(foldTutor([asked]).typesWaiting).toBe(true);
    expect(foldTutor([asked]).rows.has(2)).toBe(true);
    // A typed message answers nothing, so the card keeps waiting.
    expect(proposal([asked, row(3, "user", 2, "why numeric?")], 2).state).toBe("waiting");
  });

  test("shows what was accepted, which a rewind takes back", () => {
    const items = [asked, row(3, "user", 2, "Use these question types: Numeric")];
    expect(proposal(items, 2).state).toEqual({ kept: false, types: ["numeric"] });
    expect(foldTutor(items).typesWaiting).toBe(false);
    expect(proposal(items.slice(0, 1), 2).state).toBe("waiting");
  });

  test("shows that the current types were kept", () => {
    const items = [asked, row(3, "user", 2, KEEP_TYPES_MESSAGE)];
    expect(proposal(items, 2).state).toEqual({ kept: true });
  });

  test("is replaced by a newer one, and only that is answered", () => {
    const items = [asked, row(3, "user", 2, "add code"), row(4, "assistant", 2, offer("numeric, code"))];
    expect(proposal(items, 2).state).toBe("passed");
    expect(proposal(items, 4).state).toBe("waiting");
    const answered = [...items, row(5, "user", 3, "Use these question types: Code")];
    expect(proposal(answered, 2).state).toBe("passed");
    expect(proposal(answered, 4).state).toEqual({ kept: false, types: ["code"] });
  });

  test("written again within its run moves to the later block", () => {
    const items = [asked, row(3, "assistant", 1, offer("code"))];
    expect(foldTutor(items).blocks.get(blockKey(2, 0))?.draw).toBe("none");
    expect(foldTutor(items).rows.has(2)).toBe(false);
    expect(proposal(items, 3).state).toBe("waiting");
  });

  test("is passed once a later run asks a question", () => {
    const items = [asked, row(3, "user", 2, "just ask"), row(4, "assistant", 2, ask("q1"))];
    expect(proposal(items, 2).state).toBe("passed");
    expect(foldTutor(items).typesWaiting).toBe(false);
  });

  test("still waits beside a question from its own run", () => {
    const together = [row(2, "assistant", 1, `${offer("choice")}\n\n${ask("q1")}`)];
    expect(proposal(together, 2).state).toBe("waiting");
    expect(proposal([asked, row(3, "assistant", 1, ask("q1"))], 2).state).toBe("waiting");
  });
});
