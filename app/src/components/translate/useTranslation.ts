import { useCallback, useEffect, useRef, useState } from "react";

import { cancelTranslation, newRequestId, translateSelection } from "@/lib/translate/api";
import { needsCall, type Entries } from "@/lib/translate/entries";
import type { ModelMode } from "@/lib/translate/modes";
import type { SelectionKind } from "@/lib/translate/scope";

interface Source {
  text: string;
  kind: SelectionKind;
  target: string;
  learning: string;
}

/**
 * One window's results, a call per mode the student opens and none again:
 * toggling back reads what is kept. Closing (unmounting) cancels what is still
 * running. A rejection is the mode's entry until it is chosen again.
 */
export function useTranslation(source: Source) {
  const [entries, setEntries] = useState<Entries>({});
  const held = useRef<Entries>({});
  const alive = useRef(true);
  const latest = useRef(source);
  latest.current = source;

  const put = useCallback((mode: ModelMode, entry: Entries[ModelMode]) => {
    held.current = { ...held.current, [mode]: entry };
    if (alive.current) setEntries(held.current);
  }, []);

  const ensure = useCallback(
    (mode: ModelMode) => {
      if (!needsCall(held.current, mode)) return;
      const requestId = newRequestId();
      put(mode, { status: "loading", requestId });
      translateSelection(requestId, { ...latest.current, mode })
        .then((text) => put(mode, { status: "done", text }))
        .catch((e) => put(mode, { status: "error", message: e instanceof Error ? e.message : String(e) }));
    },
    [put],
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const kept: Entries = {};
      for (const [mode, entry] of Object.entries(held.current) as [ModelMode, NonNullable<Entries[ModelMode]>][]) {
        if (entry.status === "loading") cancelTranslation(entry.requestId);
        else kept[mode] = entry;
      }
      held.current = kept;
    };
  }, []);

  return { entries, ensure };
}
