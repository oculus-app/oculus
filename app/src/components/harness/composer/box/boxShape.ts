/** What a tutoring chat's message box shows, and how tall it may be. Pure. */

export interface BoxShape {
  /** The box grows to half the pane and may be expanded: the Chat page's, in
   *  every mode. */
  sized: boolean;
  /** A tutoring box: it docks the tutor's question and takes a written
   *  answer. */
  rich: boolean;
  /** Asking about a written question: the box is the plain one. */
  asking: boolean;
  /** It holds a written answer's boxes. */
  writing: boolean;
  /** Return adds a line and ⌘↩ sends: a multi-part answer. (In a code block
   *  it does in any box; the editor says so per key.) */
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
    question: { parts: readonly string[] };
  } | null;
}): BoxShape {
  const { flow } = i;
  const written = !!flow?.written;
  // A question a session asked in Chat docks too.
  const rich = i.docks && (i.tutoring || written);
  const asking = written && flow!.open && !flow!.locked && flow!.tab === "ask";
  const writing = rich && !asking && written && flow!.answering;
  const lines = writing && flow!.question.parts.length > 0;
  return { sized: i.docks, rich, asking: rich && asking, writing, lines };
}

/** The page header and the space under the composer. */
const AROUND_COMPOSER = 64;
const LEAST = 72;

/** The box's cap in a pane `pane` tall, beside `others`: the rest of the
 *  composer, the answer panel included. Half the pane, less where the pane is
 *  too short for that and everything beside it. */
export function boxLimit(pane: number, others: number): number {
  return Math.min(Math.floor(pane / 2), Math.max(LEAST, pane - others - AROUND_COMPOSER));
}
