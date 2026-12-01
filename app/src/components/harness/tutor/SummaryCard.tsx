import { useRef, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import { InfoGroup, InfoRow } from "@/components/harness/threadInfo/InfoRow";
import { InlineMd } from "@/components/markdown/MdComponents";
import { Button } from "@/components/ui/button";
import { useClipMotion } from "@/hooks/ui/useClipMotion";
import { countRows, stepGroups, type TutorSession } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { useTutorActions } from "./context";
import { PracticeMenu } from "./PracticeMenu";
import { StepIcon } from "./stepIcons";

/** How many weak spots show before "Show N more". */
const FOLD = 3;

/** Weak spots are sentences, so they wrap, and they can hold maths; past
 *  `FOLD` they fold. */
function WeakSpots({ rows }: { rows: string[] }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const animateNext = useClipMotion(list, all);
  const hidden = rows.length - FOLD;
  return (
    <section aria-label="Weak spots" className="border-t border-border-subtle py-1">
      <h3 className="px-2.5 pt-1.5 pb-0.5 font-sans text-[11px] font-medium text-muted-foreground">Weak spots</h3>
      <ul ref={list} className="my-0 list-none pl-0">
        {(all ? rows : rows.slice(0, FOLD)).map((weak, i) => (
          <li key={i} className="my-0 flex gap-2.5 px-2.5 py-1 text-[12.5px] leading-5">
            <span className="flex h-5 w-[15px] shrink-0 items-center justify-center">
              <WarningCircle size={15} className="text-warning" />
            </span>
            <InlineMd text={weak} className="min-w-0" />
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => {
            animateNext();
            setAll((a) => !a);
          }}
          className="w-full cursor-pointer rounded-lg px-2.5 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {all ? "Show less" : `Show ${hidden} more`}
        </button>
      )}
    </section>
  );
}

/** A session's steps, result counts and weak spots: one body for the panel and
 *  the summary card, so the two cannot differ. */
export function SummaryBody({ session, className }: { session: TutorSession; className?: string }) {
  const counts = countRows(session.counts);
  return (
    <div className={cn("flex flex-col [&>section:first-child]:border-t-0", className)}>
      {stepGroups(session.map).map((group) => (
        <InfoGroup
          key={group.status}
          heading={group.heading}
          rows={group.nodes}
          render={(node) => (
            <InfoRow key={node.id} icon={<StepIcon status={node.status} size={15} />} label={node.label} title={node.label} />
          )}
        />
      ))}
      <section aria-label="Results" className="border-t border-border-subtle py-1">
        <h3 className="px-2.5 pt-1.5 pb-1 font-sans text-[11px] font-medium text-muted-foreground">Results</h3>
        {counts.length ? (
          <dl className="my-0 grid grid-cols-2 gap-x-4 gap-y-0.5 px-2.5 pb-1 text-[12.5px] leading-5">
            {counts.map(({ label, n }) => (
              <div key={label} className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="m-0 tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="my-0 px-2.5 pb-1 text-[12.5px] leading-5 text-muted-foreground">None graded</p>
        )}
      </section>
      {session.weak.length > 0 && <WeakSpots rows={session.weak} />}
    </div>
  );
}

/** The card an ended session leaves in its reply. The latest session's one
 *  takes the chat back to Chat, and a lesson's offers practice on it, on a
 *  surface that can (`TutorActions`). */
export function SummaryCard({ session, latest }: { session: TutorSession; latest: boolean }) {
  const actions = useTutorActions();
  const lesson = session.mode !== "practice";
  return (
    <div data-tutor-summary className="my-3 overflow-hidden rounded-xl border border-border bg-card">
      <div role="heading" aria-level={3} className="border-b border-border-subtle px-3.5 py-2 font-display text-[13px] font-semibold">
        Summary
      </div>
      {/* The reply's markdown styles outrank utilities; the body keeps the card's type. */}
      <SummaryBody session={session} className="p-1 [&_:is(h3,p,ul,dl)]:my-0! [&_h3]:text-[11px]!" />
      {latest && actions && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle px-3 py-2">
          {lesson && <PracticeMenu actions={actions} />}
          {actions.chat ? (
            <span className="text-xs text-muted-foreground">In Chat</span>
          ) : (
            <Button size="xs" variant={lesson ? "outline" : "default"} onClick={actions.backToChat}>
              Back to Chat
            </Button>
          )}
          {actions.refused && <span className="text-xs text-destructive">{actions.refused}</span>}
        </div>
      )}
    </div>
  );
}
