import { ContinueCard } from "@/components/home/ContinueCard";
import { OculusIcon } from "@/components/icons/OculusIcon";
import { HomeAsk } from "@/components/home/HomeAsk";
import { RhythmCard } from "@/components/home/RhythmCard";
import { SyncControl } from "@/components/home/SyncControl";
import { TodayCard } from "@/components/home/TodayCard";
import { useHeadline } from "@/components/home/useHeadline";
import { useHomeBrief } from "@/components/home/useHomeBrief";
import { useNow } from "@/hooks/ui/useNow";
import { briefLine, salutation, suggestions } from "@/lib/activity/homeBrief";

/**
 * Home is where a study session starts: a heading that greets the student
 * by name for the session they're in, a way into a chat, then three blocks in
 * one centred column — what was open last beside today's calendar, then the
 * study rhythm across the width. What was open last and a day's activity open
 * in this tab; today's event card opens beside, as on Calendar. The sentences
 * are templates over the page's reads, never a model call (docs/shell.md,
 * "Home").
 */
export default function HomePage() {
  // `useNow`, so a window left open overnight updates its heading; the
  // blocks take it too, one clock for the page.
  const now = useNow();
  const { events, due } = useHomeBrief();

  const loaded = events !== null && due !== null;
  const title = useHeadline(events, now) ?? `${salutation(now)}.`;
  const line = briefLine(events ?? [], now);

  return (
    <div className="page-scroll @container/home">
      <div className="mx-auto max-w-[976px] px-4 pt-4 pb-16 @min-[640px]/home:px-8">
        <div className="flex min-h-8 justify-end">
          <SyncControl />
        </div>

        <header className="mt-4 @min-[900px]/home:mt-10">
          <h1 className="max-w-[780px] font-display text-[28px] leading-[1.15] font-medium tracking-[-0.02em] text-balance text-foreground @min-[640px]/home:text-[38px]">
            {/* The owl leads the sentence in the accent, set in the line like a word. */}
            <OculusIcon
              aria-hidden
              weight="fill"
              className="mr-[0.3em] inline-block size-[1.05em] -translate-y-[0.1em] align-middle text-brand"
            />
            {title}
          </h1>
          <p className="mt-3 text-[15px] text-muted-foreground">
            {line.date}
            {line.exam && (
              <>
                {" · "}
                <span className="font-medium text-foreground">{line.exam}</span>
              </>
            )}
          </p>
        </header>

        <div className="mt-8">
          <HomeAsk suggestions={loaded ? suggestions(events, due, now) : []} />
        </div>

        <div className="mt-12 grid gap-4 @min-[820px]/home:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <ContinueCard />
          <TodayCard events={events} now={now} />
          <RhythmCard now={now} />
        </div>
      </div>
    </div>
  );
}
