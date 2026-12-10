import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CaretRight, Chat, Play, Sparkle, type Icon } from "@phosphor-icons/react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SubjectIcon } from "@/components/subjects/SubjectIcon";
import { loadRecent, type RecentItem } from "@/lib/activity/home";
import { fileKindOf } from "@/lib/files/kinds";
import { FILE_ACCESSED_EVENT, filePageHref, fileTitle, openFileSmart } from "@/lib/files/openFile";
import { displayCode, fmtAgo, sqliteUtcToMs } from "@/lib/format/format";
import { displayLocale } from "@/lib/format/locale";
import { chatHref } from "@/lib/harness";
import { LECTURES_CHANGED_EVENT, lecturePagePath } from "@/lib/lectures";
import { findStartedLectureEnds, progressLabel, watchedFraction } from "@/lib/lectures/end";
import { lectureLabel } from "@/lib/planning/calendar";
import { openBeside } from "@/lib/shell/tabRouters";
import { cn } from "@/lib/utils";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { FOCUS, Panel } from "./Panel";
import { startChat } from "./startChat";
import { useHomeSection } from "./useHomeSection";

/** File access and lecture write-back; not `LECTURE_PROGRESS_EVENT`, which
 *  fires every few seconds of playback. Module-level for a stable reference. */
const EVENTS = [FILE_ACCESSED_EVENT, LECTURES_CHANGED_EVENT];

/** The lead item and three more under it. */
const SHOWN = 4;

/** What a Continue row needs, whatever the item's kind. */
interface Entry {
  key: string;
  kind: "lecture" | "file" | "thread";
  title: string;
  /** Raw subject code, or null for a library-wide thread. */
  code: string | null;
  subjectId: number | null;
  glyph: Icon;
  tone: string;
  /** "Lecture", "PDF", "Chat". */
  label: string;
  at: number | undefined;
  open: () => void;
  tabHref: string | null;
}

/**
 * The lecture, file or chat last opened, large, with its next step, over a
 * row of the three before it (`loadRecent`, the last two weeks). A lecture
 * shows its frame and how much is left.
 */
export function ContinueCard() {
  const [items, setItems] = useState<RecentItem[] | null>(null);
  const navigate = useNavigate();
  const subjects = useHarnessStore((s) => s.subjects);

  useEffect(() => {
    void useHarnessStore.getState().loadSubjects();
  }, []);

  const reload = useCallback(() => {
    loadRecent(SHOWN)
      .then((rows) => {
        setItems(rows);
        findStartedLectureEnds(rows.flatMap((r) => (r.kind === "lecture" ? [r.lecture] : [])));
      })
      .catch((e) => {
        console.error(e);
        setItems([]);
      });
  }, []);

  useHomeSection(reload, EVENTS);

  const toEntry = (item: RecentItem): Entry => {
    const at = sqliteUtcToMs(item.at);
    if (item.kind === "lecture") {
      const { lecture } = item;
      return {
        key: `lecture:${lecture.id}`,
        kind: "lecture",
        title: lectureLabel(lecture.title, lecture.subject_code),
        code: lecture.subject_code,
        subjectId: lecture.subject_id,
        glyph: Play,
        tone: "text-reference-lecture",
        label: "Lecture",
        at,
        open: () => openBeside(lecturePagePath(lecture)),
        tabHref: lecturePagePath(lecture),
      };
    }
    if (item.kind === "file") {
      const { file } = item;
      const kind = fileKindOf(file.filename);
      return {
        key: `file:${file.id}`,
        kind: "file",
        title: fileTitle(file),
        code: file.subject_code,
        subjectId: file.subject_id,
        glyph: kind.icon,
        tone: kind.tone,
        label: kind.label,
        at,
        // `openFileSmart` records the access and fires the event itself.
        open: () => openFileSmart(file),
        tabHref: filePageHref(file),
      };
    }
    const { thread } = item;
    const code = subjects.find((s) => s.id === thread.subject_id)?.code ?? null;
    return {
      key: `thread:${thread.id}`,
      kind: "thread",
      title: thread.title ?? "",
      code,
      subjectId: thread.subject_id,
      glyph: Chat,
      tone: "text-reference-discussion",
      label: "Chat",
      at,
      open: () => navigate(chatHref(thread.id, thread.title)),
      tabHref: null,
    };
  };

  const entries = items?.map(toEntry) ?? [];
  const [lead, ...rest] = entries;
  const leadItem = items?.[0];

  return (
    <Panel title="Pick up where you left off">
      {items === null && <Skeleton className="h-40 rounded-xl" />}
      {items && !lead && (
        <p className="py-6 text-[14px] text-muted-foreground">
          Lectures, files and chats you open show up here, so you can pick them up again.
        </p>
      )}
      {lead && leadItem && (
        <Lead
          entry={lead}
          item={leadItem}
          onAsk={() =>
            startChat(navigate, `Help me with ${lead.label.toLowerCase()} “${lead.title}”: `, "chat", lead.subjectId)
          }
        />
      )}
      {rest.length > 0 && (
        <ul className="mt-5 grid gap-2 @min-[560px]/home:grid-cols-3">
          {rest.map((e) => (
            <li key={e.key} className="min-w-0">
              <button
                type="button"
                onClick={e.open}
                data-tab-href={e.tabHref ?? undefined}
                className={cn(
                  "flex w-full min-w-0 items-center gap-3 rounded-xl bg-card px-3 py-2.5 text-left transition-colors hover:bg-surface-raised",
                  FOCUS,
                )}
              >
                <e.glyph size={16} className={cn("shrink-0", e.tone)} aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-[13px] text-foreground">{e.title}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">
                    {e.label} · {fmtAgo(e.at)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Lead({ entry, item, onAsk }: { entry: Entry; item: RecentItem; onAsk: () => void }) {
  const lecture = item.kind === "lecture" ? item.lecture : null;
  const thumb = useLectureThumb(lecture?.id ?? null, !!(lecture?.video_path || lecture?.video2_path));

  let sub: string;
  if (lecture) {
    const recorded = new Date(lecture.date);
    sub = Number.isNaN(recorded.getTime())
      ? "Lecture recording"
      : `Recorded ${recorded.toLocaleDateString(displayLocale, { weekday: "long", day: "numeric", month: "short" })}`;
  } else {
    sub = `Opened ${fmtAgo(entry.at)}`;
  }

  const openLabel = entry.kind === "lecture" ? "Resume" : entry.kind === "thread" ? "Continue chat" : "Open";
  const watched = lecture ? watchedFraction(lecture) : null;

  return (
    <div className="grid items-center gap-6 @min-[640px]/home:grid-cols-[minmax(0,1fr)_minmax(0,240px)]">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
          {entry.code ? <SubjectIcon code={entry.code} size={13} /> : <entry.glyph size={13} className={entry.tone} aria-hidden />}
          <span className="truncate">
            {entry.code ? displayCode(entry.code) : "Library"} · {entry.label}
          </span>
        </p>
        <h3 className="mt-2 line-clamp-2 [overflow-wrap:anywhere] font-display text-[22px] leading-tight font-semibold tracking-[-0.01em] text-foreground">
          {entry.title}
        </h3>
        <p className="mt-1.5 text-[14px] text-muted-foreground">{sub}</p>

        {lecture && watched != null && (
          <div className="mt-5 flex items-center gap-3 text-[13px] tabular-nums text-muted-foreground">
            <span
              className="h-1 flex-1 overflow-hidden rounded-full bg-surface-raised"
              role="progressbar"
              aria-label="Watched"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(watched * 100)}
            >
              <span className="block h-full rounded-full bg-brand" style={{ width: `${watched * 100}%` }} />
            </span>
            <span className="shrink-0">{progressLabel(lecture).text}</span>
          </div>
        )}

        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={entry.open} data-tab-href={entry.tabHref ?? undefined}>
            {entry.kind === "lecture" ? <Play weight="fill" /> : <CaretRight />}
            {openLabel}
          </Button>
          {entry.kind !== "thread" && (
            <Button variant="secondary" onClick={onAsk}>
              <Sparkle />
              Ask about this {entry.kind === "lecture" ? "lecture" : "file"}
            </Button>
          )}
        </div>
      </div>

      {lecture && thumb && (
        <button
          type="button"
          onClick={entry.open}
          aria-label={`Resume ${entry.title}`}
          className={cn("relative hidden overflow-hidden rounded-xl bg-card @min-[640px]/home:block", FOCUS)}
        >
          <img src={thumb} alt="" className="aspect-video w-full object-cover" />
          <span className="absolute inset-0 grid place-items-center">
            <span className="grid size-11 place-items-center rounded-full bg-black/70 text-white">
              <Play size={18} weight="fill" />
            </span>
          </span>
        </button>
      )}
    </div>
  );
}

/** The lecture's frame from Rust (`lecture_thumbnail`), once it is downloaded. */
function useLectureThumb(id: string | null, downloaded: boolean): string | null {
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    setThumb(null);
    if (!id || !downloaded) return;
    let stale = false;
    invoke<string | null>("lecture_thumbnail", { lectureId: id })
      .then((path) => !stale && setThumb(path ? convertFileSrc(path) : null))
      .catch((e) => console.error(`[oculus] thumbnail for ${id}:`, e));
    return () => {
      stale = true;
    };
  }, [id, downloaded]);
  return thumb;
}
