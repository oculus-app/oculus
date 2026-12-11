import { ChatsCircle, GraduationCap, VideoCamera } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import type { DiscussionRow, LectureRow, LessonRow, SlideRow } from "@/lib/search/courseContent";
import { fmtRange } from "@/lib/lectures/media/clock";
import { NavRow } from "../NavRow";
import { SubjectMeta } from "../SubjectDot";
import { Chip } from "../types/Parts";
import { SlideThumb } from "./SlideThumb";
import { SnippetText } from "./SnippetText";

interface RowProps<T> {
  index: number;
  row: T;
  onOpen: (newTab: boolean) => void;
}

/** A date or category that gives way first when the pane narrows. */
const Optional = ({ children }: { children: ReactNode }) => (
  <span className="@max-[540px]/pane:hidden">{children}</span>
);

const Meta = ({ children }: { children: ReactNode }) => (
  <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 @max-[440px]/pane:justify-start">{children}</span>
);

export function SlideResult({ index, row, onOpen }: RowProps<SlideRow>) {
  return (
    <NavRow
      index={index}
      wideLead
      lead={<SlideThumb file={{ filename: row.filename, relative_path: row.relativePath }} page={row.page} />}
      title={row.filename}
      sub={<SnippetText snippet={row.snippet} />}
      meta={
        <Meta>
          <SubjectMeta code={row.subject} detail={`p.${row.page}`} />
        </Meta>
      }
      onOpen={onOpen}
    />
  );
}

/** `date` is the day as the row shows it, with a start time when two lectures share the day. */
export function LectureResult({ index, row, date, onOpen }: RowProps<LectureRow> & { date: string }) {
  return (
    <NavRow
      index={index}
      lead={<VideoCamera size={15} className="text-reference-lecture" />}
      title={row.title}
      sub={<SnippetText snippet={row.snippet} />}
      meta={
        <Meta>
          {row.subject && <SubjectMeta code={row.subject} />}
          <Optional>{date}</Optional>
          <Chip tone="bad">{fmtRange(row.from, row.to)}</Chip>
        </Meta>
      }
      onOpen={onOpen}
    />
  );
}

export function DiscussionResult({ index, row, onOpen }: RowProps<DiscussionRow>) {
  return (
    <NavRow
      index={index}
      lead={<ChatsCircle size={15} className="text-reference-discussion" />}
      title={row.number != null ? `#${row.number}: ${row.title}` : row.title}
      sub={<SnippetText snippet={row.snippet} />}
      meta={
        <Meta>
          <SubjectMeta code={row.subject} />
          {row.category && <Optional>{row.category}</Optional>}
          {row.answered != null && <Chip tone={row.answered ? "ok" : "plain"}>{row.answered ? "Answered" : "Unanswered"}</Chip>}
        </Meta>
      }
      onOpen={onOpen}
    />
  );
}

export function LessonResult({ index, row, onOpen }: RowProps<LessonRow>) {
  return (
    <NavRow
      index={index}
      lead={<GraduationCap size={15} className="text-reference-lesson" />}
      title={row.title}
      sub={
        <>
          {row.slide && <span className="block truncate text-foreground/80">{row.slide.title}</span>}
          <SnippetText snippet={row.snippet} />
        </>
      }
      meta={
        <Meta>
          <SubjectMeta code={row.subject} />
          {row.module && <Optional>{row.module}</Optional>}
        </Meta>
      }
      onOpen={onOpen}
    />
  );
}
