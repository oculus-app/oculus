import type { ReactNode } from "react";
import { CircleNotch, DownloadSimple } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import type { Lecture } from "@/lib/db";
import { fmtDurationSecs, fmtLectureDate } from "@/lib/lectures";
import { cn } from "@/lib/utils";

interface MissingVideoProps {
  title: ReactNode;
  detail: ReactNode;
  downloading: boolean;
  progress: { percent: number; phase: string } | null;
  /** Why the last download failed; said in place of `detail` until the next
   *  one starts. */
  error?: string | null;
  onDownload: () => void;
  /** Where the body sits in its frame. */
  className?: string;
}

/**
 * A black frame's body while its video is not on disk: a title, a line under
 * it, then Download video, or the download's progress while one runs. The
 * lecture player draws it as `DownloadPrompt`; a reply's clip draws it too,
 * so its text blocks are `div`s, which a reply's paragraph styles don't reach.
 */
export function MissingVideo({ title, detail, downloading, progress, error, onDownload, className }: MissingVideoProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-4 text-white/60 p-6", className)}>
      <div className="text-sm font-medium text-white">{title}</div>
      {error && !downloading ? (
        <div role="alert" className="max-w-sm text-center text-xs text-destructive line-clamp-2">
          Download failed: {error}
        </div>
      ) : (
        <div className="text-xs">{detail}</div>
      )}
      {downloading ? (
        <div className="flex items-center gap-2 text-sm">
          <CircleNotch size={16} className="animate-spin" />
          <span>
            {progress?.phase === "compressing"
              ? "Compressing…"
              : `Downloading… ${progress?.percent ?? 0}%`}
          </span>
        </div>
      ) : (
        <Button
          size="sm"
          className="gap-2 bg-white/10 hover:bg-white/20 text-white border-white/20"
          variant="outline"
          onClick={onDownload}
        >
          <DownloadSimple size={14} /> Download video
        </Button>
      )}
    </div>
  );
}

interface DownloadPromptProps {
  lecture: Lecture;
  downloading: boolean;
  progress: { percent: number; phase: string } | null;
  onDownload: () => void;
}

/** What the lecture player's frame shows while the video is not on disk. */
export function DownloadPrompt({ lecture, downloading, progress, onDownload }: DownloadPromptProps) {
  return (
    <MissingVideo
      className="flex-1"
      title={lecture.title}
      detail={
        <>
          {fmtLectureDate(lecture.date)} · {fmtDurationSecs(lecture.duration_seconds)}
        </>
      }
      downloading={downloading}
      progress={progress}
      onDownload={onDownload}
    />
  );
}
