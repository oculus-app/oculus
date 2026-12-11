import type { Lecture } from "@/lib/db";
import { newMark, type LectureMark } from "@/lib/lectures/mark";
import { lecturePagePath } from "@/lib/lectures/pagePath";
import { openBeside } from "@/lib/shell/tabRouters";
import { useTabStore } from "@/stores/shell/tabStore";

/** The route and router state that open `lecture` at a moment: `&at=` for the
 *  player, and the mark the transcript is banded with. */
export function lectureAtTarget(
  lecture: Pick<Lecture, "id" | "subject_id" | "title">,
  from: number,
  to?: number,
  phrase?: string,
): { href: string; state: { mark: LectureMark } } {
  return { href: lecturePagePath(lecture, from), state: { mark: newMark(from, to, phrase) } };
}

/** Opens a lecture at `from`–`to` (lecture seconds) in the side panel, or with
 *  `newTab` a tab of its own, marked as a match: a chat citation or a search
 *  hit, which also passes the `phrase` typed. */
export function openLectureAt({
  lecture,
  from,
  to,
  phrase,
  newTab = false,
}: {
  lecture: Pick<Lecture, "id" | "subject_id" | "title">;
  from: number;
  to?: number;
  phrase?: string;
  newTab?: boolean;
}): void {
  const { href, state } = lectureAtTarget(lecture, from, to, phrase);
  if (newTab) useTabStore.getState().addTab(href, state);
  else openBeside(href, state);
}
