import type { ReactNode } from "react";
import { TreeStructure } from "@phosphor-icons/react";
import { InlineMd } from "@/components/markdown/MdComponents";
import { Button } from "@/components/ui/button";
import {
  LEARN_STAGES,
  practiceProblem,
  stageIndex,
  stepOf,
  type PracticeProblem,
  type SessionMode,
  type TutorQuestion,
  type TutorSession,
} from "@/lib/harness";
import { cn } from "@/lib/utils";
import { SummaryBody } from "./SummaryCard";

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="px-2.5 pt-1.5 pb-0.5 font-sans text-[11px] font-medium text-muted-foreground">{children}</h3>;
}

function Goal({ goal }: { goal: string | null }) {
  return (
    <section aria-label="Goal" className="pt-0.5">
      <Heading>Goal</Heading>
      <InlineMd
        text={goal ?? "Not set"}
        className={cn("block px-2.5 pb-1 text-[12.5px] leading-5", !goal && "text-muted-foreground")}
      />
    </section>
  );
}

function StageBar({ at }: { at: number | null }) {
  return (
    <ol aria-label="Stage" className="grid grid-cols-4 gap-1 px-2.5 pt-1.5 pb-2.5">
      {LEARN_STAGES.map((stage, i) => (
        <li
          key={stage}
          aria-current={at === i ? "step" : undefined}
          className={cn(
            "border-t-[3px] pt-1 text-[11px] leading-4",
            at != null && i <= at ? "border-brand" : "border-secondary",
            at === i ? "font-semibold text-foreground" : "text-muted-foreground",
          )}
        >
          {stage}
        </li>
      ))}
    </ol>
  );
}

/** One practice problem: its number and how many hints it has had while it
 *  is open; once ended, what it tested. Hint and Show solution are the answer
 *  bar's, beside the problem. */
function Problem({ problem }: { problem: PracticeProblem }) {
  const { number, hints, target } = problem;
  const level = !hints ? "No hints" : `Hint ${hints} of 5`;
  return (
    <>
      <section aria-label="Problem" className="px-2.5 py-2">
        <div className="font-display text-[15px] font-semibold">{number == null ? "Problem" : `Problem ${number}`}</div>
        <div className="text-xs text-muted-foreground tabular-nums">{target == null ? level : `Done · ${level}`}</div>
      </section>
      {target != null && (
        <section aria-label="Tested" className="border-t border-border-subtle py-1">
          <Heading>Tested</Heading>
          <InlineMd text={target} className="block px-2.5 pb-1 text-[12.5px] leading-5" />
        </section>
      )}
    </>
  );
}

function ViewMap({ onViewMap, className }: { onViewMap: () => void; className: string }) {
  return (
    <div className={cn("border-border-subtle px-1.5", className)}>
      <Button size="xs" variant="outline" className="w-full" onClick={onViewMap}>
        <TreeStructure />
        View map
      </Button>
    </div>
  );
}

interface Shown {
  session: TutorSession;
  mode: SessionMode;
  /** The question waiting for an answer. */
  open: TutorQuestion | null;
  sources: ReactNode;
  onViewMap: () => void;
}

/**
 * The session's details, by its stage: what the chip above the message box
 * opens. An open practice problem shows nothing that could name its target or
 * method. `sources` is drawn where the goal is, and left out beside a problem.
 * It only reads: pausing, hints and ending live elsewhere, once each.
 */
export function SessionPanel(shown: Shown) {
  return <Stage {...shown} />;
}

function Stage({
  session,
  mode,
  open,
  sources,
  onViewMap,
}: Shown) {
  // Above a summary, whose list can run past the window; under a step, below.
  const viewMap = (className: string) => session.map && <ViewMap onViewMap={onViewMap} className={className} />;
  if (session.stage === "ended") {
    return (
      <>
        {viewMap("border-b pt-1 pb-2")}
        <SummaryBody session={session} />
      </>
    );
  }
  const problem = practiceProblem(session, mode, open);
  if (problem) return <Problem problem={problem} />;
  if (mode === "practice") {
    if (session.stage === "close") return <SummaryBody session={session} />;
    return (
      <>
        <Goal goal={session.goal} />
        {sources}
      </>
    );
  }
  const step = session.stage === "teach" ? stepOf(session) : null;
  return (
    <>
      <Goal goal={session.goal} />
      <StageBar at={stageIndex(session)} />
      {session.stage === "close" ? (
        <>
          {viewMap("border-t pt-2 pb-2")}
          <div className="border-t border-border-subtle">
            <SummaryBody session={session} />
          </div>
        </>
      ) : (
        <>
          {step && (
            <section aria-label="Step" className="border-t border-border-subtle py-1">
              <Heading>
                Step {step.n} of {step.of}
              </Heading>
              <p className="px-2.5 pb-1 text-[12.5px] font-medium leading-5">{step.label}</p>
            </section>
          )}
          {sources}
        </>
      )}
      {session.stage === "teach" && viewMap("border-t pt-2 pb-1")}
    </>
  );
}
