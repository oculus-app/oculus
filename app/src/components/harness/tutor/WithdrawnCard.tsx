import { Flag } from "@phosphor-icons/react";
import type { TutorQuestion } from "@/lib/harness/tutorCards";
import { questionLabel } from "@/lib/harness/tutorSide";
import { AskButton } from "./side/AskButton";

/** What is left of a question the student withdrew as faulty: one line, and
 *  the ? its side chat stays under. */
export function WithdrawnCard({ question }: { question: TutorQuestion }) {
  return (
    <div className="my-3 flex min-w-0 items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-xs text-muted-foreground">
      <Flag size={14} className="shrink-0" />
      <p className="min-w-0 flex-1">{`“${questionLabel(question)}” withdrawn as faulty. Its result no longer counts.`}</p>
      <AskButton since={question.since} />
    </div>
  );
}
