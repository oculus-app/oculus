import { useEffect } from "react";
import { isPdfBacked } from "@/lib/files/fileTypes";
import { parseSetViewed } from "@/lib/files/courseFiles";
import { useParseStore } from "@/stores/sync/parseStore";
import { usePipelineStore } from "@/stores/sync/pipelineStore";
import { useIndexStore } from "@/stores/sync/indexStore";

/**
 * Automatically boosts the currently open PDF-backed file in the parse and
 * embed queues whenever it is waiting (`queued` or `upload_wait` for parse;
 * `queued` for embed). Uses the replaceable lower-tier viewed slot so browsing
 * never accumulates a queue or buries explicit manual Prioritise presses, and
 * never stamps `prioritisedAt` in File Activity.
 */
export function useViewedPriority(relativePath: string | null): void {
  const path = relativePath && isPdfBacked(relativePath) ? relativePath : null;
  const parseJob = useParseStore((s) => (path ? s.jobs[path] : undefined));
  const embedStage = usePipelineStore((s) => (path ? s.items[path]?.embed : undefined));

  const needsParse =
    path != null &&
    parseJob != null &&
    (parseJob.status === "queued" ||
      (parseJob.status === "running" && parseJob.phase === "upload_wait"));
  const needsEmbed = path != null && embedStage === "queued";

  useEffect(() => {
    if (!needsParse || !path) return;
    parseSetViewed(path).catch(() => {});
    return () => {
      parseSetViewed(null).catch(() => {});
    };
  }, [needsParse, path]);

  useEffect(() => {
    if (!needsEmbed || !path) return;
    useIndexStore.getState().setViewed(path);
    return () => {
      useIndexStore.getState().setViewed(null);
    };
  }, [needsEmbed, path]);
}

/** Component wrapper for `useViewedPriority` so hook-free switch hosts can mount it per branch. */
export function ViewedPriority({ path }: { path: string | null }) {
  useViewedPriority(path);
  return null;
}
