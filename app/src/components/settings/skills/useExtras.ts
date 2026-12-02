import { useCallback, useEffect, useRef, useState } from "react";
import { harnessExtras, type Extras } from "@/lib/harness/extras";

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

/** `harness_extras` on mount and on `reload` (which asks the CLIs afresh),
 *  the last result kept across mounts. A failed read keeps the rows it had
 *  and reports `error`. */
export function useExtras() {
  const [extras, setExtras] = useState<Extras | null>(cache);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const live = useRef(true);

  const load = useCallback((refresh: boolean) => {
    setLoading(true);
    setError(null);
    read(refresh).then(
      (next) => {
        cache = next;
        if (live.current) setExtras(next);
      },
      (e) => {
        if (live.current) setError(String(e));
      },
    ).finally(() => {
      if (live.current) setLoading(false);
    });
  }, []);

  useEffect(() => {
    live.current = true;
    load(false);
    return () => {
      live.current = false;
    };
  }, [load]);

  const reload = useCallback(() => load(true), [load]);

  return { extras, error, loading, reload };
}
