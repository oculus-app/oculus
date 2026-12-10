import { invoke } from "@tauri-apps/api/core";

/**
 * A stretch of one lecture recording that says the query's words, in lecture
 * time (`app/src-tauri/src/lectures/search/library.rs`, `Hit`).
 */
export interface LectureTextHit {
  /** The lecture's id. */
  id: string;
  /** `YYYY-MM-DD`. */
  date: string;
  /** The start as stored (ISO); two lectures of one day differ in it. */
  at: string;
  /** Null when the lecture's subject is gone. */
  subject: string | null;
  title: string;
  /** Whole seconds of lecture time: the start rounded down, the end up. */
  from: number;
  to: number;
  /** The best 30 s window of the passage. */
  text: string;
  /** `<recording folder>#t=<from>-<to>`; null before the folder is chosen. */
  reference: string | null;
  /** Higher is better. */
  score: number;
}

/**
 * Lecture passages that say `query`'s words, best first, from every
 * transcript on record or one subject's. A query with no searchable word
 * (only stop words, or nothing) and a query nothing matches both resolve to
 * `[]`; a failure rejects with the message.
 */
export function searchLectureText(
  query: string,
  subjectId?: number,
  limit = 8,
): Promise<LectureTextHit[]> {
  return invoke<LectureTextHit[]>("search_lecture_text", {
    query,
    subjectId: subjectId ?? null,
    limit,
  });
}
