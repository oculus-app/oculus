import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { useTabActive } from "@/components/tabs/TabContext";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  HEAT_MIN_WEEKS,
  bestStreak,
  chartDays,
  dayKey,
  fmtUsage,
  heatWeeks,
  loadUsageDays,
  perDayUsed,
  rangeTotals,
  usageStreak,
  weekColumns,
  type UsageDay,
} from "@/lib/activity/usage";
import { ActivityCard } from "./ActivityCard";
import { EVENTS, POLL_MS } from "./activity/constants";
import { Panel, PanelLink } from "./Panel";
import { DayActivity } from "./rhythm/DayActivity";
import { Heatmap } from "./rhythm/Heatmap";
import { useHomeSection } from "./useHomeSection";

/**
 * The study habit at a glance, across Home's width: the current streak, the
 * average active day over the last 30 and the days studied, over a heatmap of
 * active time per day with as many weeks as fit, up to a year. A picked day's
 * activity shows under it (`DayActivity`), today's when Home opens. Activity
 * opens the full 30-day chart (`ActivityCard`) in a dialog.
 */
export function RhythmCard({ now }: { now: Date }) {
  const [days, setDays] = useState<Map<string, UsageDay> | null>(null);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState(false);
  const active = useTabActive();

  const reload = useCallback(() => {
    loadUsageDays(new Date())
      .then(setDays)
      .catch((e) => {
        console.error(e);
        setDays(new Map());
      });
    setVersion((v) => v + 1);
  }, []);

  useHomeSection(reload, EVENTS);

  // Pings land in `usage_hours` with no event, so the card polls, as Activity does.
  useEffect(() => {
    if (!active) return;
    const id = setInterval(reload, POLL_MS);
    return () => clearInterval(id);
  }, [active, reload]);

  // As many weeks as the panel's width holds, measured on the heatmap's own box.
  const box = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(HEAT_MIN_WEEKS);
  const loaded = days !== null;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // Less the box's 4px padding a side, which keeps the picked day's ring in.
    const fit = () => setCount(heatWeeks(el.clientWidth - 8));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded]);

  const today = dayKey(now);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const weeks = useMemo(() => weekColumns(now, count), [today, count]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const month = useMemo(() => chartDays(now), [today]);
  const first = weeks[0]?.[0]?.key ?? today;

  // The day under the heatmap: today until one is picked, and today again
  // once the picked day falls off the weeks shown.
  const [picked, setPicked] = useState<string | null>(null);
  const selected = picked && picked >= first && picked <= today ? picked : today;

  const streak = days ? usageStreak(days, now) : 0;
  const best = days ? bestStreak(days) : 0;
  const studiedToday = (days?.get(today)?.active ?? 0) > 0;
  const avg = days ? perDayUsed(rangeTotals(days, month)) : 0;
  const studied = days ? weeks.flat().filter((d) => d && (days.get(d.key)?.active ?? 0) > 0).length : 0;

  const streakNote = studiedToday
    ? "You've studied today. Keep it going."
    : streak > 0
      ? `Study today to make it ${streak + 1}.`
      : "Study today to start a new run.";

  return (
    <Panel
      title="Your study rhythm"
      className="@min-[820px]/home:col-span-2"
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
        <>
          <div className="mb-5 flex flex-wrap gap-x-10 gap-y-4">
            <Figure value={String(streak)} unit="day streak">
              {streakNote} {best > 0 && `Best run: ${best} ${best === 1 ? "day" : "days"}.`}
            </Figure>
            <Figure value={avg > 0 ? fmtUsage(avg) : "—"} unit="">
              on a day you studied, last 30 days
            </Figure>
            <Figure value={String(studied)} unit="">
              days studied in the last {weeks.length} weeks
            </Figure>
          </div>
          <div ref={box} className="min-w-0 overflow-hidden p-1">
            <Heatmap weeks={weeks} days={days} today={today} selected={selected} onSelect={setPicked} />
          </div>
          <DayActivity day={selected} today={today} first={first} version={version} onSelect={setPicked} />
        </>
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
    <div className="min-w-[150px]">
      <p className="font-display text-[34px] leading-none font-normal tracking-[-0.02em] tabular-nums text-foreground">
        {value}
        {unit && <span className="ml-1.5 text-[15px] tracking-normal text-muted-foreground">{unit}</span>}
      </p>
      <p className="mt-2 text-[13px] leading-snug text-muted-foreground">{children}</p>
    </div>
  );
}
