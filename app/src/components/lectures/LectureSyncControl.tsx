import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowsClockwise, Check } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { useTauriEvent } from "@/hooks/backend/useEvents";
import { LECTURES_CHANGED_EVENT } from "@/lib/lectures";

/** A course's lecture sync as Rust reports it (`echo360::cache::SyncStep`). */
type SyncStep =
  | { step: "connecting" }
  | { step: "listing" }
  | { step: "saving"; total: number }
  | { step: "transcripts"; done: number; total: number }
  | { step: "done"; total: number; added: number }
  | { step: "failed" };

/** How long the result stays before the button comes back. */
const RESULT_MS = 4000;

type Running = Exclude<SyncStep, { step: "done" } | { step: "failed" }>;

/** How much of the ring each step fills; the transcripts step fills the rest
 *  a lecture at a time. The steps are not equal in time, so the ring also
 *  turns, to show it is working while a step lasts. */
function fill(s: Running): number {
  switch (s.step) {
    case "connecting":
      return 0.2;
    case "listing":
      return 0.45;
    case "saving":
      return 0.65;
    case "transcripts":
      return 0.65 + (0.35 * s.done) / Math.max(s.total, 1);
  }
}

function label(s: SyncStep): string {
  switch (s.step) {
    case "connecting":
      return "Connecting to Echo360…";
    case "listing":
      return "Finding recordings…";
    case "saving":
      return `Saving ${s.total} ${s.total === 1 ? "lecture" : "lectures"}…`;
    case "transcripts":
      return `Fetching transcripts, ${s.done} of ${s.total}…`;
    case "done":
      return s.added > 0 ? `${s.added} new ${s.added === 1 ? "lecture" : "lectures"}` : "Up to date";
    case "failed":
      return "";
  }
}

/**
 * The Lectures page's Sync lectures control. While a sync of this subject
 * runs, started here or by the app-wide sync, it is a status line: a ring
 * filled by the step, and the step's name. The result shows briefly, then the
 * button comes back. A failure is the caller's to show (`onError`).
 */
export function LectureSyncControl({
  subjectId,
  onError,
}: {
  subjectId: number;
  onError: (message: string | null) => void;
}) {
  const [step, setStep] = useState<SyncStep | null>(null);

  useTauriEvent<SyncStep & { courseId: number }>("lecture-sync-progress", ({ payload }) => {
    if (payload.courseId === subjectId) setStep(payload);
  });

  useEffect(() => setStep(null), [subjectId]);

  // The result's moment, then the button again; a failure goes straight back.
  useEffect(() => {
    if (step?.step === "failed") setStep(null);
    if (step?.step !== "done") return;
    const t = setTimeout(() => setStep(null), RESULT_MS);
    return () => clearTimeout(t);
  }, [step]);

  const sync = async () => {
    // Shown at once; Rust's own Connecting follows within a tick.
    setStep({ step: "connecting" });
    onError(null);
    try {
      await invoke<number>("echo360_sync_lectures", { canvasCourseId: subjectId });
      window.dispatchEvent(new CustomEvent(LECTURES_CHANGED_EVENT));
    } catch (e) {
      setStep(null);
      onError(String(e));
    }
  };

  if (step?.step === "done") {
    return (
      <span role="status" className="inline-flex h-6 items-center gap-1.5 px-2 text-[11px] text-muted-foreground">
        <Check size={11} weight="bold" className="text-success" />
        {label(step)}
      </span>
    );
  }

  if (step && step.step !== "failed") {
    return (
      <span role="status" className="inline-flex h-6 items-center gap-1.5 px-2 text-[11px] text-muted-foreground">
        <StepRing fill={fill(step)} />
        {label(step)}
      </span>
    );
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-6 gap-1.5 px-2 text-[11px] text-muted-foreground"
      onClick={sync}
    >
      <ArrowsClockwise size={11} />
      Sync lectures
    </Button>
  );
}

/** An 11px ring: the arc is how far through the steps, and it turns slowly. */
function StepRing({ fill }: { fill: number }) {
  const r = 5;
  const circumference = 2 * Math.PI * r;
  return (
    <svg
      viewBox="0 0 14 14"
      aria-hidden
      className="size-[11px] shrink-0 animate-[spin_1.4s_linear_infinite] will-change-transform"
    >
      <circle cx="7" cy="7" r={r} fill="none" strokeWidth="2" className="stroke-border" />
      <circle
        cx="7"
        cy="7"
        r={r}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - fill)}
        transform="rotate(-90 7 7)"
        className="stroke-brand transition-[stroke-dashoffset] duration-300 ease-out"
      />
    </svg>
  );
}
