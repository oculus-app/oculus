/** What a tutoring chat's message box shows, and how tall it may be. Pure. */
import { readCode, type CodeDraft } from "@/lib/harness/codeDraft";

export interface BoxShape {
  /** The box grows to half the pane and may be expanded: the Chat page's, in
   *  every mode. */
  sized: boolean;
  /** A tutoring box: it takes code and a written answer, under its row. */
  rich: boolean;
  /** It has its Text / Code row: not while asking about a written question,
   *  whose Ask box is the plain one. */
  bar: boolean;
  /** It holds a written answer's boxes. */
  writing: boolean;
  /** The plain box is a code box, over this code. */
  code: CodeDraft | null;
  /** Return adds a line and ⌘↩ sends: code, and a multi-part answer. */
  lines: boolean;
}

export function boxShape(i: {
  /** The surface docks tutor questions, and no agent question has the box. */
  docks: boolean;
  /** The chat is in Learn or Practice. */
  tutoring: boolean;
  flow: {
    written: boolean;
    open: boolean;
    locked: string | null;
    tab: "answer" | "ask" | null;
    answering: boolean;
    drafts: readonly string[];
    question: { parts: readonly string[] };
  } | null;
  draft: string;
}): BoxShape {
  const { flow } = i;
  const written = !!flow?.written;
  // A question a session asked in Chat docks too.
  const rich = i.docks && (i.tutoring || written);
  const asking = written && flow!.open && !flow!.locked && flow!.tab === "ask";
  const bar = rich && !asking;
  const writing = bar && written && flow!.answering;
  const code = bar && !writing ? readCode(i.draft) : null;
  const lines = writing ? flow!.question.parts.length > 0 || !!readCode(flow!.drafts[0] ?? "") : !!code;
  return { sized: i.docks, rich, bar, writing, code, lines };
}

/** The row above the box, with its gap. */
export const BAR_HEIGHT = 28;
/** The page header and the space under the composer. */
const AROUND_COMPOSER = 64;
const LEAST = 72;

/** The box's cap in a pane `pane` tall, beside `others`: the rest of the
 *  composer, the answer panel included. Half the pane, less where the pane is
 *  too short for that and everything beside it. */
export function boxLimit(pane: number, others: number): number {
  return Math.min(Math.floor(pane / 2), Math.max(LEAST, pane - others - AROUND_COMPOSER));
}
