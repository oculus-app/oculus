import { useRef, useSyncExternalStore } from "react";
import type { Lecture } from "@/lib/db";
import { recordingRow, subscribeRecordings } from "./useRecording";

type Row = Lecture | null | undefined;

/**
 * `useRecording` for each of `folders`, in order, from the same shared rows:
 * one hook for a list that grows while a reply streams. The array is the
 * same object until one of its rows changes.
 */
export function useRecordings(folders: string[]): Row[] {
  const last = useRef<Row[]>([]);
  const snapshot = () => {
    const next = folders.map(recordingRow);
    const prev = last.current;
    if (prev.length === next.length && prev.every((row, i) => row === next[i])) return prev;
    last.current = next;
    return next;
  };
  return useSyncExternalStore(subscribeRecordings, snapshot, snapshot);
}
