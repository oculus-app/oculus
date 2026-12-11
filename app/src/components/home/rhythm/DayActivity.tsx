import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Book, CaretLeft, CaretRight, Cards, Chat, Clock, Exam, House, NotePencil, Play, type Icon } from "@phosphor-icons/react";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSubjects } from "@/hooks/data/useSubjects";
import {
  addDays,
  dayKey,
  fmtUsage,
  loadDayActivity,
  unlistedTime,
  type ActivityDay,
  type DayEntry,
} from "@/lib/activity/usage";
import type { Subject } from "@/lib/db";
import { fileKindOf } from "@/lib/files/kinds";
import { filePageHref, fileTitle, openKnown } from "@/lib/files/openFile";
import { displayCode } from "@/lib/format/format";
import { displayLocale } from "@/lib/format/locale";
import { chatHref } from "@/lib/harness";
import { lecturePagePath } from "@/lib/lectures";
import { lectureLabel } from "@/lib/planning/calendar";
import { navigateActive } from "@/lib/shell/tabRouters";
import { useSubjectColor } from "@/stores/planning/subjectIconStore";
import { cn } from "@/lib/utils";
import { TYPE_SERIES } from "../activity/constants";
import { FOCUS } from "../Panel";

/** Review's and Quizzes' routes for one subject (`RevisionLayout` reads it). */
const revisionHref = (page: "review" | "quizzes", subjectId: number | null) =>
  `/revision/${page}${subjectId == null ? "" : `?subject=${subjectId}&topic=all`}`;

/**
 * One day's activity under the heatmap (`loadDayActivity`): when the student
 * was active, time by type and subject, then what they worked on, each
 * opening in this tab. `day` is a `YYYY-MM-DD` key; `version` changes when
 * the panel re-reads, so today's view keeps up.
 */
export function DayActivity({
  day,
  today,
  first,
  version,
  onSelect,
}: {
  day: string;
  today: string;
  /** The oldest day the heatmap shows, where ‹ stops. */
  first: string;
  version: number;
  onSelect: (key: string) => void;
}) {
  const [data, setData] = useState<{ day: string; activity: ActivityDay } | null>(null);
  const { subjects } = useSubjects();
  const byId = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stale = false;
    const show = (activity: ActivityDay) => {
      if (stale) return;
      holdHeight(box.current);
      setData({ day, activity });
    };
    loadDayActivity(day)
      .then(show)
      .catch((e) => {
        console.error(e);
        show({ hours: [], active: 0, types: [], subjects: [], entries: [] });
      });
    return () => {
      stale = true;
    };
  }, [day, version]);

  useLayoutEffect(() => {
    const el = box.current;
    const page = el?.closest(".page-scroll");
    if (!el || !page) return;
    // Fit once for the new day, then give back the rest as the page scrolls up.
    const release = () => releaseHeight(el, page);
    release();
    page.addEventListener("scroll", release, { passive: true });
    return () => page.removeEventListener("scroll", release);
  }, [data]);

  // The day shown: the last one read stays up, heading and all, while the
  // next reads, so a step never flashes a skeleton.
  const shown = data?.day ?? day;
  const step = (n: number) => {
    const [y, m, d] = day.split("-").map(Number);
    const key = dayKey(addDays(new Date(y, m - 1, d), n));
    if (key <= today && key >= first) onSelect(key);
  };

  return (
    <div ref={box}>
      <DayActivityView
        day={shown}
        isToday={shown === today}
        activity={data?.activity ?? null}
        canPrev={day > first}
        canNext={day < today}
        onStep={step}
        subjects={byId}
      />
    </div>
  );
}

// WebKit pulls the scroll up when the page gets shorter, even mid-swap, so a
// step from the bottom would move ‹ › and the heatmap out from under the pointer.
function holdHeight(box: HTMLElement | null) {
  if (box) box.style.minHeight = `${box.offsetHeight}px`;
}

/** Shrinks the held height to what the scroll position still needs. Never
 *  grows it: WebKit's rubber band scrolls past the end. */
function releaseHeight(box: HTMLElement, page: Element) {
  const held = parseFloat(box.style.minHeight) || 0;
  if (held === 0) return;
  const rest = page.scrollHeight - box.offsetHeight;
  const needed = page.scrollTop + page.clientHeight - rest;
  box.style.minHeight = `${Math.max(0, Math.min(held, needed))}px`;
}

/** The day view itself, from its data; `activity` is null before the first read. */
export function DayActivityView({
  day,
  isToday,
  activity,
  canPrev,
  canNext,
  onStep,
  subjects,
}: {
  day: string;
  isToday: boolean;
  activity: ActivityDay | null;
  canPrev: boolean;
  canNext: boolean;
  onStep: (n: number) => void;
  subjects: Map<number, Subject>;
}) {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const long = date.toLocaleDateString(displayLocale, { weekday: "long", day: "numeric", month: "long" });
  const active = activity?.active ?? 0;
  const entries = activity?.entries ?? [];

  return (
    <div className="mt-5 rounded-2xl bg-card px-[18px] py-4" aria-live="polite">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="mr-auto flex flex-wrap items-baseline gap-x-2 font-display text-[15px] font-semibold text-foreground">
          {isToday ? "Today" : long}
          {active > 0 && activity && (
            <small className="font-sans text-[13px] font-normal tabular-nums text-muted-foreground">
              {fmtUsage(active)} active{isToday && " so far"} · {activeSpan(activity.hours)}
            </small>
          )}
        </h3>
        <StepButton label="Day before" disabled={!canPrev} onClick={() => onStep(-1)} glyph={CaretLeft} />
        <StepButton label="Day after" disabled={!canNext} onClick={() => onStep(1)} glyph={CaretRight} />
      </div>

      {activity === null ? (
        <Skeleton className="mt-3 h-24 rounded-xl" />
      ) : active === 0 && entries.length === 0 ? (
        <p className="mt-2.5 text-[14px] text-muted-foreground">
          {isToday ? "Nothing yet today. What you open shows up here as you go." : `No study recorded on ${long}.`}
        </p>
      ) : (
        <>
          {active > 0 && <Summary activity={activity} subjects={subjects} />}
          {entries.length > 0 ? (
            <>
              <p className="mt-4 mb-1.5 text-[11.5px] text-muted-foreground">What you studied</p>
              <div className="-mx-2 grid gap-0.5 @min-[700px]/home:grid-cols-2 @min-[700px]/home:gap-x-2">
                {entries.map((e) => (
                  <EntryRow key={entryKey(e)} entry={e} subjects={subjects} />
                ))}
              </div>
            </>
          ) : (
            <p className="mt-2.5 text-[13px] text-muted-foreground">Nothing to list for this day.</p>
          )}
          <Note activity={activity} />
        </>
      )}
    </div>
  );
}

function StepButton({
  label,
  disabled,
  onClick,
  glyph: Glyph,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  glyph: Icon;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A span keeps the tooltip on a disabled button, which gets no pointer events. */}
        <span>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground hover:bg-surface hover:text-foreground disabled:opacity-35"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
          >
            <Glyph size={14} />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** "9 am – 1 pm": the first active hour to the end of the last. */
function activeSpan(hours: number[]): string {
  const on = hours.flatMap((s, h) => (s > 0 ? [h] : []));
  if (on.length === 0) return "";
  return `${hourLabel(on[0])} – ${hourLabel(on[on.length - 1] + 1)}`;
}

function hourLabel(h: number): string {
  if (h === 24) return "midnight";
  return `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
}

const BAR_PX = 36;

function Summary({ activity, subjects }: { activity: ActivityDay; subjects: Map<number, Subject> }) {
  return (
    <div className="mt-3 grid gap-3.5 @min-[700px]/home:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div>
        <p className="mb-1.5 text-[11.5px] text-muted-foreground">When</p>
        <div className="grid grid-cols-24 items-end gap-0.5" style={{ height: BAR_PX }} aria-label="Active time per hour" role="img">
          {activity.hours.map((s, h) =>
            s > 0 ? (
              <span
                key={h}
                className="block rounded-t-[2px] bg-brand"
                style={{ height: Math.min(BAR_PX, Math.max(4, Math.round((BAR_PX * s) / 3600))) }}
              />
            ) : (
              <span key={h} className="block h-0.5 rounded-[1px] bg-surface-raised" />
            ),
          )}
        </div>
        <div className="mt-1 grid grid-cols-4 text-[11px] text-muted-foreground" aria-hidden>
          <span>12 am</span>
          <span>6 am</span>
          <span>12 pm</span>
          <span>6 pm</span>
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-[11.5px] text-muted-foreground">Time by type</p>
        <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-surface-raised">
          {activity.types.map((t) => (
            <span key={t.group} className="block h-full" style={{ flex: t.seconds, background: TYPE_SERIES[t.group].color }} />
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
          {activity.types.map((t) => (
            <span key={t.group} className="inline-flex items-center gap-[5px] whitespace-nowrap">
              <span className="size-2 rounded-[2px]" style={{ background: TYPE_SERIES[t.group].color }} />
              {TYPE_SERIES[t.group].label}
              <b className="font-medium tabular-nums text-foreground">{fmtUsage(t.seconds)}</b>
            </span>
          ))}
        </div>
        <div className="mt-2.5 flex flex-wrap gap-x-3.5 gap-y-1 text-[12px] text-muted-foreground">
          {activity.subjects.map(({ subjectId, seconds }) => {
            const subject = subjects.get(subjectId);
            return (
              <span key={subjectId} className="inline-flex items-center gap-[5px] whitespace-nowrap">
                {subjectId === 0 ? (
                  <House size={12} aria-hidden />
                ) : subject ? (
                  <SubjectIcon code={subject.code} size={12} />
                ) : (
                  <Book size={12} aria-hidden />
                )}
                {subjectId === 0 ? "No subject" : subject ? displayCode(subject.code) : "Unknown subject"}
                <b className="font-medium tabular-nums text-foreground">{fmtUsage(seconds)}</b>
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Lectures and files keep one stamp each, so the list can miss some: say so. */
function Note({ activity }: { activity: ActivityDay }) {
  const missing = unlistedTime(activity);
  const parts = [
    missing.lectures > 0 && `${fmtUsage(missing.lectures)} in lectures`,
    missing.files > 0 && `${fmtUsage(missing.files)} in files`,
  ].filter(Boolean);
  if (parts.length > 0) {
    return (
      <p className="mt-2.5 text-[12px] text-muted-foreground">
        <Clock size={12} className="mr-1 inline align-[-1px]" aria-hidden />
        You spent {parts.join(" and ")} this day. Lectures and files are listed on the last day you opened them, so
        these may be on a later day.
      </p>
    );
  }
  if (activity.entries.some((e) => e.kind === "lecture" || e.kind === "file")) {
    return (
      <p className="mt-2.5 text-[12px] text-muted-foreground">Lectures and files are listed on the last day you opened them.</p>
    );
  }
  return null;
}

function entryKey(e: DayEntry): string {
  switch (e.kind) {
    case "lecture": return `lecture:${e.lecture.id}`;
    case "file": return `file:${e.file.id}`;
    case "chat": return `chat:${e.thread.id}`;
    case "review": return `review:${e.subjectId}:${e.practice}`;
  }
}

function clock(ms: number): string {
  return new Date(ms)
    .toLocaleTimeString(displayLocale, { hour: "numeric", minute: "2-digit", hour12: true })
    .replace(/\s?([ap])\.?m\.?/i, (_, p: string) => ` ${p.toLowerCase()}m`);
}

/** One thing from the day, opening in this tab; ⌘-click a new tab. */
function EntryRow({ entry, subjects }: { entry: DayEntry; subjects: Map<number, Subject> }) {
  const navigate = useNavigate();
  const time = clock(entry.at);
  const codeOf = (id: number | null) => {
    const s = id == null ? undefined : subjects.get(id);
    return s ? displayCode(s.code) : null;
  };

  let glyph: React.ReactNode;
  let title: string;
  let meta: string;
  let href: string;
  let open: () => void;
  switch (entry.kind) {
    case "lecture": {
      const { lecture } = entry;
      glyph = <Play size={16} className="shrink-0 text-reference-lecture" aria-hidden />;
      title = lectureLabel(lecture.title, lecture.subject_code);
      meta = `${displayCode(lecture.subject_code)} · Lecture · ${time}`;
      href = lecturePagePath(lecture);
      open = () => navigateActive(href);
      break;
    }
    case "file": {
      const { file } = entry;
      const kind = fileKindOf(file.filename);
      glyph = entry.edited ? (
        <NotePencil size={16} className="shrink-0" style={{ color: "var(--color-chart-2)" }} aria-hidden />
      ) : (
        <kind.icon size={16} className={cn("shrink-0", kind.tone)} aria-hidden />
      );
      title = fileTitle(file);
      meta = `${displayCode(file.subject_code)} · ${entry.edited ? `Note · edited ${time}` : `${kind.label} · ${time}`}`;
      href = filePageHref(file);
      open = () => openKnown(file.relative_path, file, { here: true });
      break;
    }
    case "chat": {
      const { thread, messages } = entry;
      glyph = <Chat size={16} className="shrink-0 text-reference-discussion" aria-hidden />;
      title = thread.title?.trim() || "Untitled chat";
      meta = `Chat · ${messages} ${messages === 1 ? "message" : "messages"} that day · ${time}`;
      href = chatHref(thread.id, thread.title);
      open = () => navigate(href);
      break;
    }
    case "review": {
      const code = codeOf(entry.subjectId);
      glyph = <ReviewGlyph glyph={entry.practice ? Exam : Cards} code={code} />;
      title = entry.practice
        ? `Practised ${entry.cards} ${entry.cards === 1 ? "question" : "questions"}`
        : `Reviewed ${entry.cards} ${entry.cards === 1 ? "card" : "cards"}`;
      meta = `${code ?? "General"} · ${entry.practice ? "Practice" : "Review"} · ${time}`;
      href = revisionHref(entry.practice ? "quizzes" : "review", entry.subjectId);
      open = () => navigate(href);
      break;
    }
  }

  return (
    <button
      type="button"
      onClick={open}
      data-tab-href={href}
      className={cn(
        "group flex min-w-0 items-center gap-2.5 rounded-xl p-2 text-left transition-colors hover:bg-surface",
        FOCUS,
      )}
    >
      {glyph}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-foreground">{title}</span>
        <span className="block truncate text-[12px] text-muted-foreground">{meta}</span>
      </span>
      <CaretRight
        size={12}
        className="shrink-0 text-muted-foreground opacity-0 transition-opacity will-change-[opacity] group-hover:opacity-100 group-focus-visible:opacity-100"
        aria-hidden
      />
    </button>
  );
}

/** A review's glyph in its subject's colour. */
function ReviewGlyph({ glyph: Glyph, code }: { glyph: Icon; code: string | null }) {
  const color = useSubjectColor(code);
  return <Glyph size={16} className="shrink-0" style={{ color: code ? color : undefined }} aria-hidden />;
}
