import { useCallback, useEffect, useMemo, useState } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { useTabActive } from "@/components/tabs/TabContext";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  bestStreak,
  chartDays,
  dayKey,
  fmtUsage,
  heatLevel,
  loadUsageDays,
  perDayUsed,
  rangeTotals,
  usageStreak,
  weekColumns,
  type UsageDay,
} from "@/lib/activity/usage";
import { displayLocale } from "@/lib/format/locale";
import { cn } from "@/lib/utils";
import { ActivityCard } from "./ActivityCard";
import { EVENTS, POLL_MS } from "./activity/constants";
import { Panel, PanelLink } from "./Panel";
import { useHomeSection } from "./useHomeSection";

/** Columns of the heatmap: about four months. */
const WEEKS = 18;

/** Cell and gap in px; the month labels are placed on the same pitch. */
const CELL = 12;
const GAP = 3;

/** Heat steps 0–4 as tints of the brand over the panel. */
const HEAT = ["bg-surface-raised", "bg-brand/25", "bg-brand/50", "bg-brand/75", "bg-brand"];

const DAY_LABELS = ["Mon", "", "Wed", "", "Fri", "", "Sun"];

/**
 * The study habit at a glance: the current streak and the average active day
 * over the last 30, beside a heatmap of active time per day. Activity opens
 * the full 30-day chart (`ActivityCard`) in a dialog.
 */
export function RhythmCard({ now }: { now: Date }) {
  const [days, setDays] = useState<Map<string, UsageDay> | null>(null);
  const [open, setOpen] = useState(false);
  const active = useTabActive();

  const reload = useCallback(() => {
    loadUsageDays(new Date())
      .then(setDays)
      .catch((e) => {
        console.error(e);
        setDays(new Map());
      });
  }, []);

  useHomeSection(reload, EVENTS);

  // Pings land in `usage_hours` with no event, so the card polls, as Activity does.
  useEffect(() => {
    if (!active) return;
    const id = setInterval(reload, POLL_MS);
    return () => clearInterval(id);
  }, [active, reload]);

  const today = dayKey(now);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const weeks = useMemo(() => weekColumns(now, WEEKS), [today]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const month = useMemo(() => chartDays(now), [today]);

  const streak = days ? usageStreak(days, now) : 0;
  const best = days ? bestStreak(days) : 0;
  const studiedToday = (days?.get(today)?.active ?? 0) > 0;
  const avg = days ? perDayUsed(rangeTotals(days, month)) : 0;

  const streakNote = studiedToday
    ? "You've studied today. Keep it going."
    : streak > 0
      ? `Study today to make it ${streak + 1}.`
      : "Study today to start a new run.";

  return (
    <Panel
      title="Your study rhythm"
      action={
        <PanelLink onClick={() => setOpen(true)}>
          Activity
          <CaretRight size={12} />
        </PanelLink>
      }
    >
      {days === null ? (
        <Skeleton className="h-36 rounded-xl" />
      ) : (
        <div className="grid gap-6 @min-[640px]/home:grid-cols-[180px_minmax(0,1fr)]">
          <div className="space-y-5">
            <Figure value={String(streak)} unit="day streak">
              {streakNote} {best > 0 && `Best run: ${best} ${best === 1 ? "day" : "days"}.`}
            </Figure>
            <Figure value={avg > 0 ? fmtUsage(avg) : "—"} unit="">
              on a day you studied, last 30 days
            </Figure>
          </div>
          <Heatmap weeks={weeks} days={days} today={today} />
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[860px]">
          <DialogTitle>Activity</DialogTitle>
          <DialogDescription>Time spent in Oculus over the last 30 days.</DialogDescription>
          <ActivityCard now={now} />
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function Figure({ value, unit, children }: { value: string; unit: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="font-display text-[34px] leading-none font-normal tracking-[-0.02em] tabular-nums text-foreground">
        {value}
        {unit && <span className="ml-1.5 text-[15px] tracking-normal text-muted-foreground">{unit}</span>}
      </p>
      <p className="mt-2 text-[13px] leading-snug text-muted-foreground">{children}</p>
    </div>
  );
}

function Heatmap({
  weeks,
  days,
  today,
}: {
  weeks: ReturnType<typeof weekColumns>;
  days: Map<string, UsageDay>;
  today: string;
}) {
  const studied = weeks.flat().filter((d) => d && (days.get(d.key)?.active ?? 0) > 0).length;

  // A month's name over the first column that starts in it.
  const months: { col: number; name: string }[] = [];
  weeks.forEach((week, col) => {
    const first = week[0];
    if (!first) return;
    if (col === 0 || first.date.getDate() <= 7) {
      months.push({ col, name: first.date.toLocaleDateString(displayLocale, { month: "short" }) });
    }
  });

  return (
    <div className="min-w-0 overflow-x-auto">
      <div className="w-max">
        <div className="relative ml-8 h-5 text-[12px] text-muted-foreground" aria-hidden>
          {months.map((m) => (
            <span key={m.col} className="absolute" style={{ left: m.col * (CELL + GAP) }}>
              {m.name}
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <div className="grid w-6 text-[11px] text-muted-foreground" style={{ gridTemplateRows: `repeat(7, ${CELL}px)`, rowGap: GAP }} aria-hidden>
            {DAY_LABELS.map((l, i) => (
              <span key={i} className="leading-3">
                {l}
              </span>
            ))}
          </div>
          <div
            role="img"
            aria-label={`Days studied in the last ${WEEKS} weeks: ${studied}`}
            className="grid grid-flow-col"
            style={{ gridTemplateRows: `repeat(7, ${CELL}px)`, gridAutoColumns: `${CELL}px`, gap: GAP }}
          >
            {weeks.flat().map((d, i) => {
              if (!d) return <span key={`empty-${i}`} />;
              const seconds = days.get(d.key)?.active ?? 0;
              const isToday = d.key === today;
              return (
                <span
                  key={d.key}
                  title={`${d.date.toLocaleDateString(displayLocale, { weekday: "short", day: "numeric", month: "short" })}: ${fmtUsage(seconds)}`}
                  className={cn(
                    "rounded-[3px]",
                    isToday && seconds === 0 ? "ring-[1.5px] ring-brand ring-inset" : HEAT[heatLevel(seconds)],
                  )}
                />
              );
            })}
          </div>
        </div>
        <div className="mt-3 flex items-center justify-end gap-1 text-[12px] text-muted-foreground" aria-hidden>
          Less
          {HEAT.map((c) => (
            <span key={c} className={cn("size-3 rounded-[3px]", c)} />
          ))}
          More
        </div>
      </div>
    </div>
  );
}
