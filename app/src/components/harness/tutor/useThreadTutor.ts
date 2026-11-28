import { useEffect, useMemo, useState } from "react";
import { closedTutorBlocks, dockable, foldTutor, type HarnessItem, type TutorFold, type TutorQuestion } from "@/lib/harness";
import { getRunTutorMode } from "@/lib/harness/reads";
import type { TutorMode } from "@/lib/harness/types";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { streamingReply } from "../timeline/rows";

/** A thread's cards over `items`, with the closed blocks of the reply still
 *  streaming read as the row it will become (id -1). The timeline and the
 *  answer panel both ask, so they agree on the open question. */
export function useThreadTutor(threadId: number | null, items: HarnessItem[]): TutorFold {
  const runs = useHarnessStore((s) => (threadId == null ? undefined : s.runs[threadId]));
  // Changes only as a tutor block of the streaming reply closes.
  const closed = useHarnessStore((s) =>
    threadId == null ? "" : closedTutorBlocks(s.live[threadId]?.streaming ?? ""),
  );
  return useMemo(() => {
    const at = closed && threadId != null ? streamingReply(items) : null;
    if (!at) return foldTutor(items, runs);
    const streaming: HarnessItem = {
      id: -1,
      thread_id: threadId!,
      kind: "assistant",
      ref_id: null,
      content: closed,
      meta: null,
      created_at: "",
      run_id: at.run,
    };
    return foldTutor([...items, streaming], runs);
  }, [items, threadId, runs, closed]);
}

/** The mode a run carried, read once the caller needs it; undefined until
 *  then and while it is being read. */
export function useRunTutorMode(run: number | null): TutorMode | null | undefined {
  const [read, setRead] = useState<{ run: number; mode: TutorMode | null } | null>(null);
  useEffect(() => {
    if (run == null) return;
    let live = true;
    void getRunTutorMode(run).then((mode) => live && setRead({ run, mode }));
    return () => {
      live = false;
    };
  }, [run]);
  if (run == null) return undefined;
  return read?.run === run ? read.mode : undefined;
}

/** Whether a types card waits in a chat that can still answer it, which holds
 *  back Hint and Show solution. */
export function useTypesWaiting(threadId: number | null, fold: TutorFold): boolean {
  const mode = useHarnessStore((s) => s.threads.find((t) => t.id === threadId)?.tutor_mode ?? "chat");
  return fold.typesWaiting && mode !== "chat";
}

/** The question the thread's answer panel shows (`dockable`), or null. A
 *  surface with a panel leaves that question's card out of its replies. */
export function useDockedQuestion(threadId: number | null, fold: TutorFold): TutorQuestion | null {
  const mode = useHarnessStore((s) => s.threads.find((t) => t.id === threadId)?.tutor_mode ?? "chat");
  const open = threadId == null ? null : fold.open;
  const run = open?.run ?? null;
  const asked = useRunTutorMode(mode === "chat" ? run : null);
  if (!open) return null;
  return dockable(mode, run == null ? null : asked) ? open : null;
}
