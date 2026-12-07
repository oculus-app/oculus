import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";

/** The toolbar's lead: Today, previous, next and the period on screen. A
 *  view with no periods (`onStep` absent) shows only its name for it. */
export function CalendarPeriod({ period, onToday, onStep }: {
  period: string;
  onToday: () => void;
  onStep?: (dir: 1 | -1) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      {onStep && (
        <>
          <Button variant="outline" size="sm" className="shrink-0 font-normal" onClick={onToday}>
            Today
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Previous" onClick={() => onStep(-1)}>
            <CaretLeft size={13} />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Next" onClick={() => onStep(1)}>
            <CaretRight size={13} />
          </Button>
        </>
      )}
      <h2 className="ml-1 truncate font-display text-[14px] font-semibold text-foreground tabular-nums">{period}</h2>
    </div>
  );
}
