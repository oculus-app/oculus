import { useEffect } from "react";
import { CircleNotch } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { useTauriEvent } from "@/hooks/backend/useEvents";
import { LECTURE_CUT_EVENT, type LectureCutEvent } from "@/lib/lectures/cut";
import { useLectureCuts } from "@/stores/lectures/lectureCutStore";

const lectures = (n: number) => `${n.toLocaleString()} lecture${n === 1 ? "" : "s"}`;

/**
 * Cut lectures downloaded before the app cut each download by itself, so
 * their slides become frames the estimate above counts and Index embeds.
 * Cutting is local: the button decodes on this Mac and sends nothing
 * (`docs/retrieval.md`). Hidden while there is nothing to cut and no run.
 */
export function LectureCutRow({ onDrained }: { onDrained: () => void }) {
  const load = useLectureCuts((s) => s.load);
  const onEvent = useLectureCuts((s) => s.onEvent);
  useEffect(() => {
    void load();
  }, [load]);
  useTauriEvent<LectureCutEvent>(LECTURE_CUT_EVENT, (e) => {
    onEvent(e.payload);
    // New frames to price: the estimate is local and calls nothing billed.
    if (e.payload.queued === 0 && e.payload.status !== "running") onDrained();
  });
  return <LectureCutRowView />;
}

/** The row for the store as it stands; split out so tests render each state. */
export function LectureCutRowView() {
  const uncut = useLectureCuts((s) => s.uncut);
  const queued = useLectureCuts((s) => s.queued);
  const total = useLectureCuts((s) => s.total);
  const failed = useLectureCuts((s) => s.failed);
  const starting = useLectureCuts((s) => s.starting);
  const error = useLectureCuts((s) => s.error);
  const start = useLectureCuts((s) => s.start);

  const cutting = queued > 0 || starting;
  if (!cutting && !uncut && total === 0 && !error) return null;

  const done = Math.max(0, total - queued);
  const detail = cutting
    ? total > 0
      ? `Cutting ${Math.min(done + 1, total)} of ${total} · free, on this Mac`
      : "Cutting…"
    : uncut
      ? `${lectures(uncut)} downloaded but not cut, so search can't find their slides. Free, and runs on this Mac.`
      : `${lectures(total - failed)} cut. Index embeds their frames.`;

  return (
    <div className="pt-2">
      <div className="settings-row flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-foreground">Cut lectures at slide changes</p>
          <p className="text-[11px] tabular-nums text-muted-foreground">{detail}</p>
        </div>
        {cutting ? (
          <Button size="xs" variant="outline" disabled>
            <CircleNotch size={12} className="animate-spin" />
            Cutting…
          </Button>
        ) : uncut ? (
          <Button size="xs" variant="outline" onClick={() => void start()}>
            Cut {uncut.toLocaleString()} older lecture{uncut === 1 ? "" : "s"}
          </Button>
        ) : (
          <Button size="xs" variant="outline" disabled>
            All cut
          </Button>
        )}
      </div>

      {!cutting && failed > 0 ? (
        <p className="mt-2 text-[11px] leading-relaxed text-destructive">
          {lectures(failed)} could not be cut. Open one to see why and try again.
        </p>
      ) : null}

      {error ? (
        <p className="mt-2 text-[11px] leading-relaxed text-destructive">{error}</p>
      ) : null}
    </div>
  );
}
