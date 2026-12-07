import { displayLocale } from "@/lib/format/locale";

export function fmtDurationSecs(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m.toString().padStart(2, "0")}m`;
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

export function fmtLectureDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(displayLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

const LECTURE_NUMBER = /(?:^|[^A-Za-z0-9])(?:lecture\s*#?|lec\.?\s*#?|L)(\d{1,3})(?![A-Za-z0-9])/i;

/** `Lecture 15` when the title carries a lecture number, otherwise `title`. */
export function lectureShortLabel(title: string): string {
  const match = LECTURE_NUMBER.exec(title);
  return match ? `Lecture ${Number(match[1])}` : title;
}
