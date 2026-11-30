import type { ReactNode } from "react";
import { blockKey } from "@/lib/harness/tutorCards";
import { useTutorCards, useTutorRow } from "./context";
import { LessonMap } from "./LessonMap";
import { PlanButtons } from "./PlanButtons";
import { QuestionCard } from "./QuestionCard";
import { SummaryCard } from "./SummaryCard";
import { TypesCard } from "./TypesCard";
import { WithdrawnCard } from "./WithdrawnCard";

/** What a block shows while the reply is still writing it, by name; a name
 *  not here shows nothing. */
const WRITING: Record<string, string> = {
  question: "Writing a question…",
  result: "Marking your answer…",
  types: "Suggesting question types…",
  map: "Drawing the lesson map…",
};

/**
 * A `~~~tutor-*` fence, reached from `MD_COMPONENTS.pre`: what the thread's
 * fold says this block draws. `code` is the fence as code, for a block the
 * app cannot read and for markdown that is not a chat reply.
 */
export function TutorBlock({
  name,
  index,
  closed,
  code,
}: {
  name: string;
  index: number;
  closed: boolean;
  code: ReactNode;
}) {
  const row = useTutorRow();
  const cards = useTutorCards();
  if (!row) return code;
  const drawn = row.row == null ? undefined : cards.blocks.get(blockKey(row.row, index));
  // Its source never flashes while it arrives.
  if (row.streaming && (!closed || !drawn)) {
    const label = WRITING[name];
    return label ? (
      <div className="my-3 rounded-xl border border-border bg-card px-3.5 py-3 text-xs font-medium">
        <span className="text-shimmer">{label}</span>
      </div>
    ) : null;
  }
  if (!drawn || drawn.draw === "source") return code;
  const key = blockKey(row.row!, index);
  if (drawn.draw === "map")
    return <LessonMap map={drawn.map} source={drawn.source} footer={cards.planMap === key && <PlanButtons />} />;
  if (drawn.draw === "types") return <TypesCard key={key} proposal={drawn.proposal} />;
  if (drawn.draw === "withdrawn") return <WithdrawnCard question={drawn.question} />;
  if (drawn.draw === "summary") return <SummaryCard session={drawn.summary} latest={cards.summaryCard === key} />;
  return drawn.draw === "card" ? <QuestionCard card={drawn.card} /> : null;
}

/** A fence whose name is still arriving (`remarkWidgets`): nothing while the
 *  reply streams, since it may yet be a tutor block; code once it has ended. */
export function TutorFenceNaming({ code }: { code: ReactNode }) {
  return useTutorRow()?.streaming ? null : code;
}
