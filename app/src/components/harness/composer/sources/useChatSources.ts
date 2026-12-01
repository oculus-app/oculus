import { useCallback, useEffect, useMemo, useState } from "react";
import { useWindowEvent } from "@/hooks/backend/useEvents";
import { resolveSources, unresolvedSource, type ResolvedSource } from "@/lib/db/sources";
import { DRIVE_CHANGED_EVENT } from "@/lib/drive/listing";
import { WORKSPACE_RESYNCED_EVENT } from "@/lib/ed/workspace";
import { commandError, harnessSetSources, NO_SOURCES, sourceKey, type ChatSources } from "@/lib/harness";
import { DOCUMENTS_CHANGED_EVENT } from "@/lib/notes/documents";
import { WHITEBOARDS_CHANGED_EVENT } from "@/lib/whiteboard/files";
import { useDraftStore } from "@/stores/chat/draftStore";
import { useSourcesStore } from "@/stores/chat/sourcesStore";

/** What changes a saved source's file: a move, a rename or a delete. */
const LIBRARY_EVENTS = [DRIVE_CHANGED_EVENT, DOCUMENTS_CHANGED_EVENT, WHITEBOARDS_CHANGED_EVENT, WORKSPACE_RESYNCED_EVENT];

/**
 * A chat's study sources and the change that saves them, for the composer's
 * control. An open chat's change goes to Rust at once (`harnessSetSources`)
 * and shows before it answers; without a thread they are the new chat's
 * (`draftKey` in `draftStore`), sent with its first message. `listed` is each
 * saved source as the library holds it now, read again when the library
 * changes and on `refresh`.
 */
export function useChatSources(threadId: number | null, draftKey: string, subjectId: number | null) {
  const saved = useSourcesStore((s) => (threadId == null ? undefined : s.byThread[threadId]));
  const starting = useDraftStore((s) => s.sources[draftKey]);
  /** Undefined until an open chat's are read: nothing may be changed yet. */
  const sources = threadId == null ? (starting ?? NO_SOURCES) : saved;
  const [refused, setRefused] = useState<string | null>(null);

  const [read, setRead] = useState(0);
  const refresh = useCallback(() => setRead((n) => n + 1), []);
  useWindowEvent(LIBRARY_EVENTS, refresh);
  useEffect(() => {
    if (threadId != null) void useSourcesStore.getState().load(threadId);
  }, [threadId, read]);

  const items = sources?.items;
  const [found, setFound] = useState<Map<string, ResolvedSource>>(() => new Map());
  useEffect(() => {
    if (!items) return;
    let live = true;
    resolveSources(items, subjectId)
      .then((rows) => live && setFound(new Map(rows.map((row) => [sourceKey(row), row]))))
      .catch((e) => console.error("read chat sources failed", e));
    return () => void (live = false);
  }, [items, subjectId, read]);
  const listed = useMemo(
    () => (items ?? []).map((item) => found.get(sourceKey(item)) ?? unresolvedSource(item, false)),
    [items, found],
  );

  const change = useCallback(
    (next: ChatSources) => {
      setRefused(null);
      if (threadId == null) return useDraftStore.getState().setSources(draftKey, next);
      const store = useSourcesStore.getState();
      store.set(threadId, next);
      harnessSetSources(threadId, next).catch((e) => {
        setRefused(commandError(e));
        void store.load(threadId);
      });
    },
    [threadId, draftKey],
  );
  const clear = useCallback(() => setRefused(null), []);
  return { sources, listed, change, refresh, refused, clear };
}
