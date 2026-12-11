import { useCallback, useEffect, useRef, useState } from "react";

import { getSpanStatus } from "@/lib/db";
import { useTauriEvent } from "@/hooks/backend/useEvents";
import { LECTURE_CUT_EVENT, retryLectureCut, type LectureCutEvent } from "@/lib/lectures/cut";

export interface LectureCut {
  running: boolean;
  /** `span_error` while the last cut failed, else null. */
  error: string | null;
  retry: () => void;
}

/**
 * The player's side of the local cut (`spans::auto`): its status read from
 * SQLite, re-read on each `LECTURE_CUT_EVENT` for this lecture. Retry clears
 * the error at once; the queue reports the rest.
 */
export function useLectureCut(lectureId: string): LectureCut {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(lectureId);
  idRef.current = lectureId;

  const reload = useCallback(async () => {
    const id = lectureId;
    const row = await getSpanStatus(id).catch(() => null);
    if (idRef.current !== id) return;
    setStatus(row?.span_status ?? null);
    setError(row?.span_error ?? null);
  }, [lectureId]);

  useEffect(() => {
    setStatus(null);
    setError(null);
    void reload();
  }, [reload]);

  useTauriEvent<LectureCutEvent>(LECTURE_CUT_EVENT, (e) => {
    if (e.payload.lectureId === idRef.current) void reload();
  });

  const retry = useCallback(() => {
    const id = idRef.current;
    setStatus(null);
    setError(null);
    retryLectureCut(id).catch((e) => {
      if (idRef.current !== id) return;
      setStatus("error");
      setError(String(e));
    });
  }, []);

  return {
    running: status === "running",
    error: status === "error" ? (error ?? "") : null,
    retry,
  };
}
