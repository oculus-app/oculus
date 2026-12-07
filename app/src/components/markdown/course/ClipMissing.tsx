import { useState } from "react";
import { MissingVideo } from "@/components/lectures/player/DownloadPrompt";
import type { Lecture } from "@/lib/db";
import { fmtLectureDate, lectureShortLabel } from "@/lib/lectures/format";
import { fmtRange } from "@/lib/lectures/media";
import {
  dlKey,
  downloadLecture,
  isDownloading,
  useLectureDownloads,
} from "@/stores/lectures/lectureDownloadStore";
import type { ClipRef } from "./refs";

/**
 * What a clip's frame holds while its lecture has no video on disk: the
 * lecture player's own empty state (`MissingVideo`), named for the clip, the
 * caption over "Lecture 15 · Fri 23 Aug · 35:35–37:05". Download video
 * fetches the whole recording, source 1, as the player's button does.
 *
 * Progress, the compressing phase and a failure are read from the shared
 * download store, so every clip of the lecture and its player show the one
 * download. It fills the `ClipFrame` it is put in and draws nothing around it.
 */
export function ClipMissing({ clip, lecture }: { clip: ClipRef; lecture: Lecture }) {
  const key = dlKey(lecture.id, 1);
  const running = useLectureDownloads((s) => isDownloading(s, lecture.id));
  const progress = useLectureDownloads((s) => s.progress[key] ?? null);
  const error = useLectureDownloads((s) => s.failed[key] ?? null);
  // A download that has landed keeps its progress line until the row, read
  // again on the download's event, turns the clip into its figure; the
  // button never comes back in between.
  const [landed, setLanded] = useState<string | null>(null);
  const downloading = running || landed === lecture.id || progress?.phase === "complete";

  const start = () => {
    const id = lecture.id;
    downloadLecture(lecture, 1).then(
      () => setLanded(id),
      // Kept in the store's `failed`, which the frame shows.
      () => {},
    );
  };

  const label = lectureShortLabel(lecture.title);
  const title = clip.caption || label;
  return (
    <MissingVideo
      className="absolute inset-0"
      title={<span className="line-clamp-2 text-center">{title}</span>}
      detail={
        <span className="tabular-nums">
          {label !== title && `${label} · `}
          {fmtLectureDate(lecture.date)} · {fmtRange(clip.from, clip.to)}
        </span>
      }
      downloading={downloading}
      progress={progress}
      error={error}
      onDownload={start}
    />
  );
}
