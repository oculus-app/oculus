import { useCallback, useEffect, useRef, useState } from "react";
import { harnessSkillCheckUpdates, harnessSkillDiscard, type SkillUpdate } from "@/lib/harness/extras";

/**
 * This visit's check for updates: run only from the button, its answer kept
 * by skill name until the page closes. A check stages a new version for each
 * skill with one (`reviewId`); the ids not yet used are discarded when a new
 * check starts and when the page closes, and the dialog discards the one it
 * opens.
 */
export function useUpdates() {
  const [updates, setUpdates] = useState<ReadonlyMap<string, SkillUpdate> | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const held = useRef(new Set<string>());

  const dropHeld = () => {
    for (const id of held.current) void harnessSkillDiscard(id).catch(() => {});
    held.current.clear();
  };

  useEffect(() => dropHeld, []);

  const check = useCallback(async (): Promise<ReadonlyMap<string, SkillUpdate> | null> => {
    dropHeld();
    setChecking(true);
    setError(null);
    try {
      const list = await harnessSkillCheckUpdates();
      for (const u of list) if (u.reviewId) held.current.add(u.reviewId);
      const next = new Map(list.map((u) => [u.name, u]));
      setUpdates(next);
      return next;
    } catch (e) {
      setError(String(e));
      return null;
    } finally {
      setChecking(false);
    }
  }, []);

  /** The dialog used or discarded this skill's staged version. */
  const settle = useCallback((name: string, updated: boolean) => {
    setUpdates((prev) => {
      const u = prev?.get(name);
      if (!prev || !u) return prev;
      if (u.reviewId) held.current.delete(u.reviewId);
      const next = new Map(prev);
      next.set(
        name,
        updated
          ? { ...u, status: "current", commit: u.latestCommit ?? u.commit, reviewId: null }
          : { ...u, reviewId: null },
      );
      return next;
    });
  }, []);

  return { updates, checking, error, check, settle };
}
