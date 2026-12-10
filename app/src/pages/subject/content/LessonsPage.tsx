import { useEffect, useMemo, useState } from "react";
import { Fold } from "@/components/ui/Fold";
import { cn } from "@/lib/utils";
import { CaretRight, ChalkboardTeacher } from "@phosphor-icons/react";
import { SubjectLoading, SubjectPage, SubjectEmpty } from "@/components/subjects/SubjectPage";
import { useSubjectFiles } from "@/hooks/data/useSubjectFiles";
import { useCourseFileData } from "@/hooks/data/useCourseFileData";
import { useCollapsedGroups } from "@/hooks/shell/useCollapsedGroups";
import { useSubject } from "@/layouts/SubjectLayout";
import { groupLessons, isLessonDoc, parseEdLesson } from "@/lib/ed/lessons";
import { refreshSlideStatuses } from "@/lib/ed/views";
import { DidYouMean } from "@/components/ui/search/DidYouMean";
import { useLessonSearch } from "@/hooks/find/useLessonSearch";
import { LessonResults } from "./lessons/LessonResults";
import { LessonRow } from "./lessons/LessonRow";
import { LessonSearchField } from "./lessons/LessonSearchField";

const COLLAPSED_KEY = "oculus-lessons-modules-collapsed";

/**
 * The subject's Ed Lessons: each lesson's index, `lessons/<id>-<slug>.md`,
 * under its Ed module in Ed's order. Rows open the lesson view in the side
 * panel. Lesson files without front matter sit in a last "Other" group. The
 * search field above finds lessons by every word of their title, module and
 * slides (`lib/ed/lessonSearch.ts`) and shows the matches in place of the list.
 */
export default function SubjectLessonsPage() {
  const subject = useSubject();
  const { byCategory, loading } = useSubjectFiles(subject.id);
  const files = useMemo(() => byCategory.lessons.filter(isLessonDoc), [byCategory.lessons]);
  const lessons = useCourseFileData(files, loading, parseEdLesson);
  const groups = useMemo(() => {
    if (!lessons) return null;
    // A file the last read predates shows by its filename until it is read.
    const byId = new Map(lessons.map((lesson) => [lesson.file.id, lesson]));
    return groupLessons(files.map((file) => byId.get(file.id) ?? parseEdLesson("", file)));
  }, [files, lessons]);
  const [query, setQuery] = useState("");
  const search = useLessonSearch(subject.id, byCategory.lessons, query);
  const { folded, setOpen } = useCollapsedGroups(COLLAPSED_KEY);
  const lessonIds = useMemo(
    () => (lessons ?? []).flatMap((lesson) => (lesson.index && lesson.lessonId > 0 ? [lesson.lessonId] : [])),
    [lessons],
  );
  const idsKey = lessonIds.join(",");
  // Ed's statuses, not the last sync's: the rows' counts read them.
  useEffect(() => refreshSlideStatuses(lessonIds), [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if ((loading && files.length === 0) || (files.length > 0 && groups == null)) {
    return <SubjectLoading count={5} />;
  }

  if (files.length === 0 || !groups) {
    return (
      <SubjectEmpty icon={<ChalkboardTeacher size={24} className="text-muted-foreground/40" />} title="No Ed lessons scraped.">
        <p className="text-xs text-muted-foreground/70 max-w-sm text-center">
          Run a sync — lessons come through the same Ed connection as Discussion,
          when the subject's Ed course has any.
        </p>
      </SubjectEmpty>
    );
  }

  const total = groups.reduce((n, group) => n + group.lessons.length, 0);
  const noun = total === 1 ? "lesson" : "lessons";
  const status = !search.active ? `${total} ${noun}`
    : search.pending ? "Searching…"
    : `${search.rows.length} of ${total} ${noun}`;

  return (
    <SubjectPage className="@container">
      <LessonSearchField query={query} onChange={setQuery} status={status} />
      {search.suggestion && (
        <DidYouMean suggestion={search.suggestion} onUse={setQuery} variant="pill" className="-mt-1 mb-3" />
      )}
      {search.error && (
        <p role="alert" className="py-3 text-xs text-destructive">Could not search the lessons: {search.error}</p>
      )}
      {search.unreadable > 0 && (
        <p className="pb-3 text-xs text-muted-foreground">
          {search.unreadable} {search.unreadable === 1 ? "lesson file" : "lesson files"} could not be read, so {search.unreadable === 1 ? "was" : "were"} not searched.
        </p>
      )}
      {search.active ? (
        search.rows.length > 0 ? <LessonResults rows={search.rows} /> : !search.pending && !search.error && (
          <p className="py-12 text-center text-sm text-muted-foreground">No lessons match</p>
        )
      ) : groups.map((group) => {
        const key = `${subject.id}:${group.key}`;
        const open = !folded.has(key);
        const count = group.lessons.length;
        return (
          <section key={group.key} className="mb-5 last:mb-0">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(key, !open)}
              className="mb-1 flex w-full items-center gap-2 py-2 text-left"
            >
              <CaretRight size={12} className={cn("shrink-0 text-muted-foreground transition-transform will-change-transform", open && "rotate-90")} />
              <span className="truncate text-[13px] font-medium text-foreground">{group.label}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {count} {count === 1 ? "lesson" : "lessons"}
              </span>
            </button>
            <Fold open={open}>
              <div className="divide-y divide-border-subtle border-y border-border-subtle">
                {group.lessons.map((lesson) => <LessonRow key={lesson.file.id} lesson={lesson} />)}
              </div>
            </Fold>
          </section>
        );
      })}
    </SubjectPage>
  );
}
