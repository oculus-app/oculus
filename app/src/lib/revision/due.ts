import { sqliteUtcToMs } from "@/lib/format/format";
import type { RevisionItem } from "./types";

export function isRevisionDue(item: Pick<RevisionItem, "status" | "due">, now: number): boolean {
  const due = sqliteUtcToMs(item.due);
  return item.status === "active" && due != null && due <= now;
}

export function subjectRevisionDue(items: RevisionItem[], subjectId: number, now: number): number {
  return items.filter((item) => item.subject_id === subjectId && isRevisionDue(item, now)).length;
}

/** Due items per subject, most first; items with no subject group under null. */
export function dueBySubject(items: RevisionItem[], now: number): { subjectId: number | null; due: number }[] {
  const counts = new Map<number | null, number>();
  for (const item of items) {
    if (isRevisionDue(item, now)) counts.set(item.subject_id, (counts.get(item.subject_id) ?? 0) + 1);
  }
  return [...counts].map(([subjectId, due]) => ({ subjectId, due })).sort((a, b) => b.due - a.due);
}
