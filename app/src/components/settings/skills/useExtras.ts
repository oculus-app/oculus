import { useCallback, useEffect, useRef, useState } from "react";
import {
  harnessExtras,
  harnessExtrasSet,
  harnessSkillRemove,
  type Extras,
  type ExtrasOff,
} from "@/lib/harness/extras";
import { useSkillStore } from "@/stores/chat/skillStore";

/** The last answer, so reopening the page shows rows at once and refreshes
 *  behind them. */
let cache: Extras | null = null;
let inflight: Promise<Extras> | null = null;

function read(refresh: boolean): Promise<Extras> {
  inflight ??= harnessExtras(refresh).finally(() => {
    inflight = null;
  });
  return inflight;
}

/**
 * `harness_extras` on mount and on `reload` (which asks the CLIs afresh), the
 * last result kept across mounts, `setOff` for the switches, `take` for the
 * rows an install answers with, and `remove`. A failed read keeps the rows it
 * had and reports `error`.
 *
 * A switch shows at once and its write joins a chain, so writes reach Rust
 * one at a time in the order made. Once the last pending write lands, the
 * page takes what Rust stored; a failed write re-reads and says so in
 * `writeError`.
 */
export function useExtras() {
  const [extras, setExtras] = useState<Extras | null>(cache);
  const [error, setError] = useState<string | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  /** A switch changed during this visit. */
  const [changed, setChanged] = useState(false);
  const live = useRef(true);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);

  const show = useCallback((next: Extras) => {
    cache = next;
    if (live.current) setExtras(next);
  }, []);

  const load = useCallback(
    (refresh: boolean) => {
      setLoading(true);
      setError(null);
      read(refresh)
        .then(show, (e) => {
          if (live.current) setError(String(e));
        })
        .finally(() => {
          if (live.current) setLoading(false);
        });
    },
    [show],
  );

  useEffect(() => {
    live.current = true;
    load(false);
    return () => {
      live.current = false;
    };
  }, [load]);

  const reload = useCallback(() => load(true), [load]);

  const setOff = useCallback(
    (off: ExtrasOff) => {
      if (!cache) return;
      show({ ...cache, off });
      setChanged(true);
      setWriteError(null);
      pending.current += 1;
      writes.current = writes.current
        .then(async () => {
          const stored = await harnessExtrasSet(off);
          pending.current -= 1;
          // A later switch is already showing; its own write settles the page.
          if (pending.current === 0 && cache) show({ ...cache, off: stored });
          useSkillStore.getState().refresh();
        })
        .catch(async (e) => {
          pending.current = Math.max(0, pending.current - 1);
          if (live.current) setWriteError(String(e));
          await read(false).then(show, () => {});
        });
    },
    [show],
  );

  /** Rows Rust answered an install with. */
  const take = useCallback(
    (next: Extras) => {
      show(next);
      setChanged(true);
      useSkillStore.getState().refresh();
    },
    [show],
  );

  /** Removes an installed skill; a failure is the caller's to show. */
  const remove = useCallback(async (name: string) => take(await harnessSkillRemove(name)), [take]);

  return { extras, error, loading, reload, setOff, writeError, changed, take, remove };
}
