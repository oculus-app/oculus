import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import type { DueSubject } from "@/lib/activity/homeBrief";
import { cn } from "@/lib/utils";
import { FOCUS, Panel } from "./Panel";

/** Subjects listed; the review page has the rest. */
const SHOWN = 4;

/** Review's route for one subject. */
function reviewHref(subjectId: number): string {
  return `/revision/review?subject=${subjectId}&topic=all`;
}

/**
 * Flashcards due now, as one figure and a bar per subject; Start review opens
 * the subject with the most. `due` is the page's read, null while it loads.
 */
export function ReviewCard({ due }: { due: DueSubject[] | null }) {
  const navigate = useNavigate();
  const total = due?.reduce((s, d) => s + d.due, 0) ?? 0;
  const shown = due?.slice(0, SHOWN) ?? [];
  const max = Math.max(1, ...shown.map((d) => d.due));

  return (
    <Panel title="Ready to review">
      {due === null ? (
        <Skeleton className="h-36 rounded-xl" />
      ) : (
        <>
          <p className="font-display text-[44px] leading-none font-normal tracking-[-0.02em] tabular-nums text-foreground">
            {total}
          </p>
          <p className="mt-2 text-[13px] text-muted-foreground">
            {total === 0
              ? "Nothing due. Accept questions in Quizzes to start reviewing."
              : `${total === 1 ? "card" : "cards"} due across ${due.length} ${due.length === 1 ? "subject" : "subjects"}`}
          </p>

          {shown.length > 0 && (
            <ul className="mt-5 space-y-1">
              {shown.map((d) => (
                <li key={d.subjectId}>
                  <button
                    type="button"
                    onClick={() => navigate(reviewHref(d.subjectId))}
                    aria-label={`Review ${d.code}: ${d.due} due`}
                    className={cn(
                      "-mx-2 grid w-[calc(100%+1rem)] grid-cols-[minmax(0,7rem)_minmax(0,1fr)_2rem] items-center gap-3 rounded-lg px-2 py-1.5 text-[13px] transition-colors hover:bg-surface-raised",
                      FOCUS,
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2 text-foreground">
                      <SubjectIcon code={d.code} size={12} />
                      <span className="truncate">{d.code}</span>
                    </span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-surface-raised">
                      <span className="block h-full rounded-full bg-brand" style={{ width: `${(d.due / max) * 100}%` }} />
                    </span>
                    <span className="text-right tabular-nums text-muted-foreground">{d.due}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <Button
            variant="secondary"
            className="mt-5 w-full"
            onClick={() => navigate(total > 0 ? reviewHref(due[0].subjectId) : "/revision/quizzes")}
          >
            {total > 0 ? "Start review" : "Open Quizzes"}
          </Button>
        </>
      )}
    </Panel>
  );
}
