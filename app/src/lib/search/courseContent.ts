/**
 * The Search tab's "Course content" engine: the words a student typed, found
 * exactly in four groups that are never mixed or re-ranked against each other
 * — slides (PDF pages), lectures (transcript moments), Ed Discussion threads
 * and Ed Lessons. Each group is searched on its own, so one that fails reports
 * its error beside the others' hits; a failure is never an empty list.
 */
import {
  getSubjects,
  listSyncedMarkdown,
  searchPageText,
  type LibraryFileHit,
} from "@/lib/db";
import { buildLessonDocs, lessonSnippet, searchLessonDocs } from "@/lib/ed/lessonSearch";
import { filterEdThreads, parseEdThread, queryWords, type EdThread } from "@/lib/ed/threads";
import { searchLectureText } from "./lectureText";
import { makeSnippet, type Snippet } from "./snippet";
import { readSyncedText } from "./syncedText";

export const DEFAULT_LIMIT_PER_GROUP = 8;

/** The four groups, by the name they have in a result. */
export type SourceId = "slides" | "lectures" | "discussion" | "lessons";

export interface CourseContentOptions {
  /** Search one subject; omitted, every subject. */
  subjectId?: number;
  limitPerGroup?: number;
  /** The groups to search; omitted, all four. A group left out is not read
   *  at all and comes back empty with no error. */
  only?: readonly SourceId[];
}

/** A group's rows, or why there are none. */
export interface Group<T> {
  hits: T[];
  /** The failure's message; null when the group searched. */
  error: string | null;
}

/** A parsed PDF's best page for the query, one row per file. */
export interface SlideRow {
  fileId: number;
  relativePath: string;
  filename: string;
  subjectId: number;
  subject: string;
  /** 1-based page number. */
  page: number;
  snippet: Snippet;
}

/** A stretch of one transcript, in lecture seconds. */
export interface LectureRow {
  id: string;
  /** Null when the code matches no subject in the library. */
  subjectId: number | null;
  subject: string | null;
  title: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** The start (ISO), to tell two lectures of one day apart. */
  at: string;
  from: number;
  to: number;
  snippet: Snippet;
  /** `<recording folder>#t=<from>-<to>`; null before the folder is chosen. */
  citation: string | null;
}

export interface DiscussionRow {
  fileId: number;
  relativePath: string;
  subjectId: number;
  subject: string;
  /** Ed's thread number. */
  number: number | null;
  title: string;
  /** A question's answered state; null for a post or announcement. */
  answered: boolean | null;
  kind: EdThread["kind"];
  category: string | null;
  posted: Date | null;
  snippet: Snippet;
}

export interface LessonRow {
  /** The lesson's index file, the one that opens it. */
  fileId: number;
  relativePath: string;
  subjectId: number;
  subject: string;
  lessonId: number;
  title: string;
  module: string | null;
  /** The slide that says the words; null when only the lesson's title or module does. */
  slide: { fileId: number; relativePath: string; title: string } | null;
  snippet: Snippet;
}

/** `unreadable` counts synced files that could not be read, so were not searched. */
export type DiscussionGroup = Group<DiscussionRow> & { unreadable: number };
export type LessonGroup = Group<LessonRow> & { unreadable: number };

export interface CourseContentResult {
  slides: Group<SlideRow>;
  lectures: Group<LectureRow>;
  discussion: DiscussionGroup;
  lessons: LessonGroup;
}

/** What the searches read; replaced in tests. */
export interface CourseContentSources {
  pageText: typeof searchPageText;
  lectureText: typeof searchLectureText;
  subjects: typeof getSubjects;
  syncedFiles: typeof listSyncedMarkdown;
  readText: typeof readSyncedText;
}

const SOURCES: CourseContentSources = {
  pageText: searchPageText,
  lectureText: searchLectureText,
  subjects: getSubjects,
  syncedFiles: listSyncedMarkdown,
  readText: readSyncedText,
};

const NO_HITS = { hits: [], error: null };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `run`'s group, or `failed`'s when it throws. */
async function settle<G extends Group<unknown>>(run: () => Promise<G>, failed: (error: string) => G): Promise<G> {
  try {
    return await run();
  } catch (e) {
    return failed(messageOf(e));
  }
}

const newestFirst = (a: EdThread, b: EdThread) => (b.posted?.getTime() ?? 0) - (a.posted?.getTime() ?? 0);

async function searchSlides(src: CourseContentSources, query: string, words: string[], subjectId: number | undefined, limit: number): Promise<Group<SlideRow>> {
  const hits = await src.pageText(query, limit, { subjectId });
  return {
    hits: hits.map<SlideRow>((h) => ({
      fileId: h.file_id,
      relativePath: h.relative_path,
      filename: h.filename,
      subjectId: h.subject_id,
      subject: h.subject_code,
      page: h.page_no,
      snippet: makeSnippet(h.text, words),
    })),
    error: null,
  };
}

/** The lecture search stems words, so "fractions" also finds "fraction": mark
 *  both by dropping a plural's `s`. */
const unplural = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);

async function searchLectures(src: CourseContentSources, query: string, words: string[], subjectId: number | undefined, limit: number): Promise<Group<LectureRow>> {
  const [hits, subjects] = await Promise.all([src.lectureText(query, subjectId, limit), src.subjects()]);
  const idOf = new Map(subjects.map((s) => [s.code, s.id]));
  const marked = words.map(unplural);
  return {
    hits: hits.map<LectureRow>((h) => ({
      id: h.id,
      subjectId: (h.subject && idOf.get(h.subject)) || null,
      subject: h.subject,
      title: h.title,
      date: h.date,
      at: h.at,
      from: h.from,
      to: h.to,
      snippet: makeSnippet(h.text, marked),
      citation: h.reference,
    })),
    error: null,
  };
}

async function searchDiscussion(src: CourseContentSources, query: string, words: string[], subjectId: number | undefined, limit: number): Promise<DiscussionGroup> {
  const { read, unreadable } = await src.readText(await src.syncedFiles("ed", subjectId));
  const threads = read.map((r) => parseEdThread(r.markdown, r.file));
  const found = filterEdThreads(threads, { query, types: new Set(), statuses: new Set(), categories: new Set() });
  // A title that says every word comes first; within a tier, the newest.
  const titled = (t: EdThread) => (words.every((w) => t.title.toLowerCase().includes(w)) ? 0 : 1);
  found.sort((a, b) => titled(a) - titled(b) || newestFirst(a, b));
  return {
    hits: found.slice(0, limit).map<DiscussionRow>((t) => {
      const file = t.file as LibraryFileHit;
      return {
        fileId: file.id,
        relativePath: file.relative_path,
        subjectId: file.subject_id,
        subject: file.subject_code,
        number: t.number,
        title: t.title,
        answered: t.resolved,
        kind: t.kind,
        category: t.category,
        posted: t.posted,
        snippet: makeSnippet(t.prose || t.title, words),
      };
    }),
    error: null,
    unreadable,
  };
}

async function searchLessons(src: CourseContentSources, query: string, words: string[], subjectId: number | undefined, limit: number): Promise<LessonGroup> {
  const { read, unreadable } = await src.readText(await src.syncedFiles("lessons", subjectId));
  const matches = searchLessonDocs(buildLessonDocs(read), query);
  return {
    hits: matches.slice(0, limit).map<LessonRow>((match) => {
      const { doc, slide } = match;
      return {
        fileId: doc.file.id,
        relativePath: doc.file.relative_path,
        subjectId: doc.file.subject_id,
        subject: doc.file.subject_code,
        lessonId: doc.lessonId,
        title: doc.title,
        module: doc.module,
        slide: slide && { fileId: slide.file.id, relativePath: slide.file.relative_path, title: slide.title },
        snippet: lessonSnippet(match, words),
      };
    }),
    error: null,
    unreadable,
  };
}

/**
 * Exact-word matches for `query` in slides, lectures, Ed Discussion and Ed
 * Lessons, searched in parallel (those in `only`). Every typed word must occur; a blank query
 * (or one with no word) searches nothing. Each group's rows are in that
 * group's own order and capped at `limitPerGroup`.
 */
export async function searchCourseContent(
  query: string,
  { subjectId, limitPerGroup = DEFAULT_LIMIT_PER_GROUP, only }: CourseContentOptions = {},
  sources: Partial<CourseContentSources> = {},
): Promise<CourseContentResult> {
  const src = { ...SOURCES, ...sources };
  const words = queryWords(query);
  if (!words.length) {
    return {
      slides: { hits: [], error: null },
      lectures: { hits: [], error: null },
      discussion: { hits: [], error: null, unreadable: 0 },
      lessons: { hits: [], error: null, unreadable: 0 },
    };
  }
  const wanted = (id: SourceId) => !only || only.includes(id);
  const [slides, lectures, discussion, lessons] = await Promise.all([
    wanted("slides") ? settle(() => searchSlides(src, query, words, subjectId, limitPerGroup), (error) => ({ hits: [], error })) : NO_HITS,
    wanted("lectures") ? settle(() => searchLectures(src, query, words, subjectId, limitPerGroup), (error) => ({ hits: [], error })) : NO_HITS,
    wanted("discussion") ? settle(() => searchDiscussion(src, query, words, subjectId, limitPerGroup), (error) => ({ hits: [], error, unreadable: 0 })) : { ...NO_HITS, unreadable: 0 },
    wanted("lessons") ? settle(() => searchLessons(src, query, words, subjectId, limitPerGroup), (error) => ({ hits: [], error, unreadable: 0 })) : { ...NO_HITS, unreadable: 0 },
  ]);
  return { slides, lectures, discussion, lessons };
}
