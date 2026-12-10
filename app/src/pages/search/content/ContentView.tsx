import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { BookOpen, CaretRight, ChatCircleText } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { Fold } from "@/components/ui/Fold";
import { useDidYouMean } from "@/hooks/find/useDidYouMean";
import { useReportSuggestion } from "@/hooks/find/useNameSuggestion";
import { useLibraryVocabulary } from "@/hooks/find/useLibraryVocabulary";
import { useSubjects } from "@/hooks/data/useSubjects";
import { openLectureAt } from "@/lib/lectures/openAt";
import { fmtLectureDate } from "@/lib/lectures";
import { openPath } from "@/lib/files/openFile";
import { chatHref } from "@/lib/harness";
import { resultsSummary, SOURCES } from "@/lib/search/contentSources";
import { splitByTerm, termsByCode, type TermBlock } from "@/lib/search/contentTerms";
import { searchCourseContent, type CourseContentResult, type SourceId } from "@/lib/search/courseContent";
import { withSameDayTimes } from "@/lib/search/sameDay";
import type { Suggestion } from "@/lib/search/suggest";
import { newChatKey, useDraftStore } from "@/stores/chat/draftStore";
import { useSearchSources } from "@/stores/shell/searchSourcesStore";
import { useTabStore } from "@/stores/shell/tabStore";
import { GroupTitle, NavStop } from "../NavRow";
import { ChoicePill, EmptyBlock, ErrorBlock, SkeletonRows, subjectOptions, Toolbar } from "../types/Parts";
import { DiscussionResult, LectureResult, LessonResult, SlideResult } from "./Rows";
import { SourceBoxes } from "./SourceBoxes";
import { useCourseContent, type Slot } from "./useCourseContent";

type Row = { subject: string | null };

/**
 * The Search tab's Course content mode: the words typed, found exactly in
 * four groups that never mix (`searchCourseContent`), each under its terms.
 * `onSuggestion` hands the page the "Did you mean" so Tab in the field takes it.
 */
export function ContentView({
  query,
  onUse,
  onSuggestion,
}: {
  query: string;
  /** Replaces the field's text, as taking the suggestion does. */
  onUse: (query: string) => void;
  onSuggestion: (s: Suggestion | null) => void;
}) {
  const navigate = useNavigate();
  const addTab = useTabStore((s) => s.addTab);
  const { setStop } = useContext(NavStop);
  const { subjects } = useSubjects();
  const ticked = useSearchSources((s) => s.ticked);
  const toggle = useSearchSources((s) => s.toggle);
  const { settled, slots, retry } = useCourseContent(query, ticked);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [unfolded, setUnfolded] = useState<ReadonlySet<SourceId>>(new Set());
  const terms = useMemo(() => termsByCode(subjects), [subjects]);
  const phrase = query.trim();

  const hits = <K extends SourceId>(id: K): CourseContentResult[K]["hits"] => {
    const slot = slots[id];
    return (slot?.status === "ready" ? slot.group.hits : []) as CourseContentResult[K]["hits"];
  };
  const pass = <T extends Row>(rows: T[]) => (chosen.size ? rows.filter((r) => r.subject != null && chosen.has(r.subject)) : rows);
  const shown = {
    slides: pass(hits("slides")),
    lectures: pass(hits("lectures")),
    discussion: pass(hits("discussion")),
    lessons: pass(hits("lessons")),
  };
  const counts = Object.fromEntries(SOURCES.map(({ id }) => [id, shown[id].length])) as Record<SourceId, number>;

  const loading = ticked.some((id) => !slots[id] || slots[id]?.status === "loading");
  const failed = ticked.filter((id) => slots[id]?.status === "error").length;
  const found = ticked.reduce((n, id) => n + counts[id], 0);
  const foundAll = ticked.reduce((n, id) => n + hits(id).length, 0);
  const foundTerms = new Set(ticked.flatMap((id) => shown[id].map((r) => terms.get(r.subject ?? "")?.key ?? ""))).size;
  const ready = settled !== "" && settled === phrase && !loading;

  // The correction is offered only when it finds something among the ticked sources.
  const vocabulary = useLibraryVocabulary(phrase.length >= 4);
  const hasResultsFor = useCallback(
    async (corrected: string) => {
      const r = await searchCourseContent(corrected, { limitPerGroup: 1, only: ticked });
      return ticked.some((id) => r[id].hits.length > 0);
    },
    [ticked],
  );
  const suggestion = useDidYouMean(phrase, vocabulary?.course, hasResultsFor);
  useReportSuggestion(suggestion, onSuggestion);
  useEffect(() => setStop(0), [settled, ticked, chosen, setStop]);

  function ask(newTab: boolean) {
    const drafts = useDraftStore.getState();
    const draft = drafts.openNewChat();
    drafts.setDraft(newChatKey(draft), phrase);
    const href = chatHref(null, null, { draft });
    if (newTab) addTab(href);
    else navigate(href);
  }

  if (!phrase && !settled) {
    return (
      <>
        <SourceBoxes ticked={ticked} slots={slots} counts={counts} onToggle={toggle} />
        <EmptyBlock title="Search the words in your course." hint="Slides, lectures and Ed, in every subject. Every word you type must appear." />
      </>
    );
  }

  const noMatch = ready && failed === 0 && foundAll === 0;
  const narrowedOut = ready && failed === 0 && foundAll > 0 && found === 0;
  const termNames = new Set([...terms.values()].map((t) => t.key));
  let index = 0;

  const lectureDates = new Map(
    withSameDayTimes(
      (slots.lectures?.status === "ready" ? slots.lectures.group.hits : []).map((r) => ({ id: r.id, detail: fmtLectureDate(r.at), at: r.at })),
    ).map((r) => [r.id, r.detail]),
  );

  function group<T extends Row>(id: SourceId, title: string, rows: T[], draw: (row: T, i: number) => ReactNode, codeOf: (row: T) => string | null = (r) => r.subject): ReactNode {
    const slot = slots[id] as Slot<unknown> | undefined;
    const body = (() => {
      if (!slot || slot.status === "loading") return <SkeletonRows label={`Searching ${title}`} rows={2} />;
      if (slot.status === "error") {
        return <ErrorBlock title={`${title} could not be searched.`} message={slot.message} onRetry={() => retry(id)} />;
      }
      if (rows.length === 0) {
        return <p className="px-2.5 py-1.5 text-[12px] text-ink-700">{chosen.size ? `No ${title} say these words in the subjects chosen.` : `No ${title} say these words, in any term.`}</p>;
      }
      const { open, earlier } = splitByTerm(rows, codeOf, terms);
      const more = earlier.reduce((n, b) => n + b.rows.length, 0);
      const folded = unfolded.has(id);
      const block = (b: TermBlock<T>) => (
        <div key={b.term.key || "none"}>
          <h4 className="mb-px mt-2.5 flex items-center gap-[7px] px-2.5 text-[11px] font-medium text-ink-700">
            <span>{b.term.name}</span>
            {b.term.tag && (
              <span className="inline-flex h-4 items-center rounded-full bg-tag-indigo-soft px-1.5 text-[10px] text-tag-indigo-text">{b.term.tag}</span>
            )}
            <span className="ml-auto tabular-nums">
              {b.rows.length} {b.rows.length === 1 ? "result" : "results"}
            </span>
          </h4>
          {b.rows.map((row) => draw(row, index++))}
        </div>
      );
      return (
        <>
          {open.map(block)}
          {earlier.length > 0 && (
            <div className="mt-2">
              <button
                type="button"
                aria-expanded={folded}
                onClick={() => setUnfolded((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set(s).add(id)))}
                className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-left text-[11.5px] font-medium text-ink-700 hover:bg-accent"
              >
                <CaretRight size={11} className={folded ? "rotate-90 transition-transform" : "transition-transform"} />
                Earlier terms
                <span className="ml-auto tabular-nums">{more} more {more === 1 ? "result" : "results"}</span>
              </button>
              <Fold open={folded}>{folded ? earlier.map(block) : null}</Fold>
            </div>
          )}
        </>
      );
    })();
    return (
      <section key={id} aria-labelledby={`search-c-${id}`} aria-busy={!slot || slot.status === "loading"}>
        <GroupTitle id={`search-c-${id}`} count={slot?.status === "ready" ? rows.length : undefined}>
          {title}
        </GroupTitle>
        {body}
      </section>
    );
  }

  const allRows: Row[] = ticked.flatMap((id) => hits(id) as Row[]);
  const subjectChoices = subjectOptions(allRows.map((r) => r.subject ?? "").filter(Boolean));

  return (
    <>
      {suggestion && (
        <div className="mt-2">
          <DidYouMean suggestion={suggestion} onUse={onUse} hint="tab" />
        </div>
      )}
      <Toolbar count={loading && found === 0 ? `Searching all ${subjects.length} subjects…` : resultsSummary(found, foundTerms, failed)}>
        <ChoicePill name="Subject" noun="subjects" icon={<BookOpen size={12} />} options={subjectChoices} chosen={chosen} onChange={setChosen} />
      </Toolbar>
      <SourceBoxes ticked={ticked} slots={slots} counts={counts} onToggle={toggle} />

      {noMatch ? (
        <>
          <EmptyBlock
            title={`No matches in ${listOf(ticked)}.`}
            hint={`Searched all ${subjects.length} ${subjects.length === 1 ? "subject" : "subjects"} across ${termNames.size} ${termNames.size === 1 ? "term" : "terms"}.`}
          />
          <AskRow onAsk={ask} />
        </>
      ) : narrowedOut ? (
        <EmptyBlock title="No results in the subjects chosen." action={{ label: "Clear subjects", run: () => setChosen(new Set()) }} />
      ) : (
        <div className="pb-2">
          {ticked.includes("slides") &&
            group("slides", "Slides", shown.slides, (row, i) => (
              <SlideResult
                key={`${row.fileId}`}
                index={i}
                row={row}
                onOpen={(newTab) => openPath(row.relativePath, { locate: { page: row.page, seq: Date.now() }, newTab })}
              />
            ))}
          {ticked.includes("lectures") &&
            group("lectures", "Lectures", shown.lectures, (row, i) => (
              <LectureResult
                key={`${row.id}:${row.from}`}
                index={i}
                row={row}
                date={lectureDates.get(row.id) ?? fmtLectureDate(row.at)}
                onOpen={(newTab) =>
                  openLectureAt({ lecture: { id: row.id, subject_id: row.subjectId ?? 0, title: row.title }, from: row.from, to: row.to, phrase, newTab })
                }
              />
            ))}
          {ticked.includes("discussion") &&
            group("discussion", "Ed Discussion", shown.discussion, (row, i) => (
              <DiscussionResult key={row.fileId} index={i} row={row} onOpen={(newTab) => openPath(row.relativePath, { newTab })} />
            ))}
          {ticked.includes("lessons") &&
            group("lessons", "Ed Lessons", shown.lessons, (row, i) => (
              <LessonResult key={row.fileId} index={i} row={row} onOpen={(newTab) => openPath(row.relativePath, { newTab })} />
            ))}
        </div>
      )}
    </>
  );
}

const listOf = (ids: readonly SourceId[]) => {
  const names = ids.map((id) => SOURCES.find((s) => s.id === id)!.label.toLowerCase().replace("ed discussion", "Ed").replace("ed lessons", "Ed"));
  return [...new Set(names)].join(", ").replace(/, ([^,]*)$/, " or $1");
};

/** The way out of an empty search: the same words, asked of the tutor. */
function AskRow({ onAsk }: { onAsk: (newTab: boolean) => void }) {
  const { stop, setStop } = useContext(NavStop);
  return (
    <div className="mt-4 flex items-center gap-3 rounded-[10px] px-3 py-2.5 text-left shadow-[0_0_0_1px_var(--color-border)] @max-[440px]/pane:flex-col @max-[440px]/pane:items-stretch">
      <ChatCircleText size={18} aria-hidden className="shrink-0 text-ink-700 @max-[440px]/pane:hidden" />
      <span className="min-w-0 flex-1 text-[12px] text-ink-700">
        <b className="block text-[12.5px] font-semibold text-foreground">Not in the course material?</b>
        Ask the tutor with these words as the first message.
      </span>
      <button
        type="button"
        data-nav
        tabIndex={stop === 0 ? 0 : -1}
        onFocus={() => setStop(0)}
        onClick={(e) => onAsk(e.metaKey || e.ctrlKey)}
        className="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-[12px] font-medium text-foreground shadow-[0_0_0_1px_var(--color-border)] outline-none hover:bg-accent focus-visible:outline focus-visible:outline-1 focus-visible:outline-brand"
      >
        <ChatCircleText size={13} aria-hidden />
        Ask in Chat
      </button>
    </div>
  );
}
