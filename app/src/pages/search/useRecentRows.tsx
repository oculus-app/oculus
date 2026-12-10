import { useEffect, useState, type ReactNode } from "react";
import { VideoCamera } from "@phosphor-icons/react";
import { SearchGlyph } from "@/components/search/SearchList";
import { tabInfo } from "@/components/tabs/tabInfo";
import { getFileByRelativePath, getLecture, type Subject } from "@/lib/db";
import { categoryIconFor } from "@/lib/files/fileTypes";
import { fmtLectureDate, lecturePageId } from "@/lib/lectures";
import { withSameDayTimes } from "@/lib/search/sameDay";
import { useRecentTabsStore, type RecentTab } from "@/stores/shell/recentTabsStore";

/** Recent rows drawn at most. */
export const RECENT_SHOWN = 6;

export interface RecentRow {
  /** One row per item: the same lecture or file reached by two routes is one. */
  key: string;
  path: string;
  icon: ReactNode;
  title: string;
  /** The subject's raw code, and a lecture's date. */
  code?: string;
  detail?: string;
  /** A lecture's start, to tell two of one day apart. */
  at?: string;
}

/** Rows resolved before, by path: a Search tab opened later draws its Recent
 *  rows, meta and all, on its first frame. */
const resolved = new Map<string, RecentRow>();

/** The rows as shown: one per item, at most `RECENT_SHOWN`, same-day lectures timed. */
function finish(all: readonly RecentRow[]): RecentRow[] {
  const seen = new Set<string>();
  const unique = all.filter((r) => !seen.has(r.key) && !!seen.add(r.key)).slice(0, RECENT_SHOWN);
  return withSameDayTimes(unique);
}

/** A lecture's or file's own record gives its type icon, subject and date; any
 *  other page (a subject, a project) is titled from its path as the new-tab
 *  page does. Rows resolve together so the list does not jump. */
async function resolve(entry: RecentTab, subjects: Subject[]): Promise<RecentRow> {
  const [pathname, search = ""] = entry.path.split("?");
  const params = new URLSearchParams(search);
  const code = (id: string) => {
    const subject = subjects.find((s) => String(s.id) === id);
    return subject?.code;
  };
  const lectureId = lecturePageId(entry.path);
  if (lectureId) {
    const lecture = await getLecture(lectureId);
    if (lecture) {
      return {
        key: `lecture:${lecture.id}`,
        path: entry.path,
        icon: <SearchGlyph spec={{ kind: "glyph", icon: VideoCamera }} />,
        title: lecture.title,
        code: code(String(lecture.subject_id)),
        detail: fmtLectureDate(lecture.date),
        at: lecture.date,
      };
    }
  }
  const rel = params.get("path");
  if (rel && /\/file$|^\/drive\/\.file$/.test(pathname)) {
    const file = await getFileByRelativePath(rel);
    if (file) {
      const info = tabInfo(entry.path, subjects, [], 15);
      return {
        key: `file:${file.id}`,
        path: entry.path,
        icon: <SearchGlyph spec={{ kind: "glyph", icon: categoryIconFor(file) }} />,
        title: info.title,
        code: code(String(file.subject_id)),
      };
    }
  }
  const info = tabInfo(entry.path, subjects, [], 15);
  return { key: entry.key, path: entry.path, icon: info.icon, title: info.title };
}

/** The start page's Recent rows, from the new-tab page's trail (`recentTabsStore`). */
export function useRecentRows(subjects: Subject[]): RecentRow[] {
  const recents = useRecentTabsStore((s) => s.recents);
  const [rows, setRows] = useState<RecentRow[]>(() => {
    const cached = recents.slice(0, RECENT_SHOWN * 2).map((e) => resolved.get(e.path));
    return cached.every(Boolean) ? finish(cached as RecentRow[]) : [];
  });
  useEffect(() => {
    let live = true;
    void Promise.all(recents.slice(0, RECENT_SHOWN * 2).map((e) => resolve(e, subjects)))
      .then((all) => {
        if (!live) return;
        // Rows read before the subjects arrived lack their codes: not kept.
        if (subjects.length > 0) recents.slice(0, RECENT_SHOWN * 2).forEach((e, i) => resolved.set(e.path, all[i]));
        setRows(finish(all));
      })
      .catch((e) => console.error("[oculus] search recent", e));
    return () => {
      live = false;
    };
  }, [recents, subjects]);
  return rows;
}
