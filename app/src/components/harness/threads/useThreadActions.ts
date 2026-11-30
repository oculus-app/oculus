import { useCallback, useMemo, useRef } from "react";
import type { PendingActions, QuestionActions } from "@/components/harness/timeline/Timeline";
import {
  commandError,
  harnessEditQueued,
  harnessEditResend,
  harnessForceStop,
  harnessInterrupt,
  harnessReorderQueued,
  harnessResume,
  harnessRewind,
  harnessSend,
  isContinueMessage,
  harnessSteerQueued,
  harnessUnqueue,
  sentTypes,
  threadSelection,
  type Provider,
  type DeliveryMode,
  type Selection,
  type SendOptions,
} from "@/lib/harness";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { usePickStore } from "@/stores/chat/pickStore";
import { startingTypes, useDraftStore } from "@/stores/chat/draftStore";
import { useNewChatMode } from "@/stores/chat/newChatMode";

interface ThreadActionsOptions {
  /** The thread the actions act on, read at call time. */
  threadId: () => number | null;
  /** Which new chat the composer is on (a draft, a lecture), read at call
   *  time; one key when the surface has a single new chat. */
  draftKey?: () => string;
  /** What the composer names: the open thread's selection (a held pick
   *  over it), else the session's. Every send carries it. */
  selection: Selection;
  /** Words a rewind handed back, for the composer. */
  onRestore: (text: string) => void;
  /** A send created a thread; the store's list is already reloaded. */
  onCreated: (id: number) => void | Promise<void>;
}

interface Starting {
  done: Promise<string | null>;
  created: number | null;
}

/**
 * A chat surface's thread actions, shared by the Chat page and the lecture
 * dock. All are stable for the component's life, so `Timeline`'s memoised
 * rows stay memoised.
 */
export function useThreadActions(opts: ThreadActionsOptions) {
  const store = useHarnessStore;
  const ref = useRef(opts);
  ref.current = opts;
  /** Each new chat's first send while it is on its way (its `extra` may take
   *  a while, and nothing shows meanwhile), and the thread it made, by
   *  `draftKey`. A send from that chat in that time goes to that thread, not
   *  to a second chat; a send from another new chat starts its own. */
  const starting = useRef(new Map<string, Starting>());

  const sendNow = useCallback(
    async (
      id: number | null,
      text: string,
      extra: () => SendOptions | Promise<SendOptions>,
      mode?: DeliveryMode,
      made?: (id: number) => void,
    ): Promise<string | null> => {
      const s = store.getState();
      const o = ref.current;
      const more = await extra();
      const { provider, model, effort } = o.selection;
      // A new chat starts under the mode its composer showed.
      // And with the last question types picked, unless the composer has its own.
      const startTutorTypes = sentTypes(startingTypes(useDraftStore.getState(), null));
      const start = id == null ? { startMode: useNewChatMode.getState().mode, startTutorTypes } : {};
      try {
        const newId = await harnessSend(id, provider, text, { model, reasoningEffort: effort, ...start, ...more }, mode);
        // The send carried the composer's pick; Rust stored it with the message.
        if (id != null) usePickStore.getState().sent(id);
        if (id == null) {
          made?.(newId);
          // Rows were written under the new id while we waited; open it.
          await s.loadThreads();
          await ref.current.onCreated(newId);
        }
        return null;
      } catch (e) {
        // The failure also arrives as an error row through the event path.
        console.error("harness send failed", e);
        if (id == null) await s.loadThreads();
        return commandError(e);
      }
    },
    [store],
  );

  /** `extra` runs after the thread id is read, for options that take a while.
   *  `mode`: how the message enters a running turn (`useSendMode`). Resolves
   *  to Rust's reason when the send was refused, else null, so a caller can
   *  give the words back (the Overview's ask bar). */
  const send = useCallback(
    async (text: string, extra: () => SendOptions | Promise<SendOptions> = () => ({}), mode?: DeliveryMode): Promise<string | null> => {
      const id = ref.current.threadId();
      if (id != null) return sendNow(id, text, extra, mode);
      const key = ref.current.draftKey?.() ?? "";
      const earlier = starting.current.get(key);
      if (earlier) {
        await earlier.done;
        // The first send made the thread, which may not be open yet.
        if (earlier.created != null) return sendNow(earlier.created, text, extra, mode);
      }
      const first: Starting = { done: Promise.resolve(null), created: null };
      first.done = sendNow(null, text, extra, mode, (made) => (first.created = made));
      starting.current.set(key, first);
      try {
        return await first.done;
      } finally {
        if (starting.current.get(key) === first) starting.current.delete(key);
      }
    },
    [sendNow],
  );

  // Stop names the run the composer showed (`liveRunId`; null only for a
  // turn the CLI started itself) and holds the queue: waiting messages stay
  // listed, and go out again on Resume or with the next message. These three
  // reject with Rust's reason, which the control that sent them shows.
  const onStop = useCallback(async (runId: number | null) => {
    const id = ref.current.threadId();
    if (id != null) await harnessInterrupt(id, runId);
  }, []);
  // Offered once a stop has gone unanswered (`stopOverdue`); it names the run.
  const onForceStop = useCallback(async (runId: number) => {
    const id = ref.current.threadId();
    if (id != null) await harnessForceStop(id, runId);
  }, []);
  const onResume = useCallback(async () => {
    const id = ref.current.threadId();
    if (id != null) await harnessResume(id);
  }, []);

  // An open thread's pick goes to Rust (`pickStore`); a new thread's is the
  // session's, sent with its first message.
  const select = useCallback(
    (change: Partial<Selection>, session: () => void) => {
      const s = store.getState();
      const id = ref.current.threadId();
      const open = s.threads.find((t) => t.id === id);
      if (!open) return session();
      usePickStore.getState().pick(open.id, threadSelection(open, undefined, s.reasoning), change);
    },
    [store],
  );
  const onProvider = useCallback(
    (p: Provider) => select({ provider: p }, () => store.getState().setProvider(p)),
    [store, select],
  );
  const onModel = useCallback(
    (m: string | null) => select({ model: m }, () => store.getState().setModel(m)),
    [store, select],
  );
  const onReasoning = useCallback(
    (r: string | null) => {
      // The session's dial also seeds threads from before levels were stored.
      store.getState().setReasoning(r);
      select({ effort: r }, () => {});
    },
    [store, select],
  );

  // Edit/retry rewind the thread to that row and send anew; Rust rewinds the
  // agent's session first, or gives it up for a fresh one (`docs/harness.md`).
  // The rows offer them once the question's own run's bridge (`questionProvider`)
  // has a `rewind`.
  const questions = useMemo((): QuestionActions => {
    // The composer's send on the open thread, e.g. after an approved permission.
    const followUp = async (text: string) => {
      const { threadId, selection } = ref.current;
      const id = threadId();
      if (id == null) return;
      await harnessSend(id, selection.provider, text, { model: selection.model, reasoningEffort: selection.effort });
      usePickStore.getState().sent(id);
    };
    // The new text goes under what the composer names, which may be another
    // provider's: Rust rewinds the question's session and switches in one commit.
    const resend = (itemId: number, text: string) => {
      const { threadId, selection } = ref.current;
      const id = threadId();
      if (id == null) return;
      // A Continue asked again still ends the pause.
      const options = { model: selection.model, reasoningEffort: selection.effort, ...(isContinueMessage(text) && { liftPause: true }) };
      harnessEditResend(id, itemId, text, options, selection.provider)
        .then(() => usePickStore.getState().sent(id))
        .catch((e) => console.error("harness edit failed", e));
    };
    return {
      edit: resend,
      retry: resend,
      // Rewind sends nothing; the words land in the composer.
      rewind: (itemId: number) => {
        const id = ref.current.threadId();
        if (id == null) return;
        harnessRewind(id, itemId)
          .then((text) => ref.current.onRestore(text))
          .catch((e) => console.error("harness rewind failed", e));
      },
      followUp,
    };
  }, []);

  const pending = useMemo(
    (): PendingActions => ({
      editQueued: async (queueId, text) => {
        const id = ref.current.threadId();
        if (id != null) await harnessEditQueued(id, queueId, text);
      },
      unqueue: async (queueId) => {
        const id = ref.current.threadId();
        if (id != null) await harnessUnqueue(id, queueId);
      },
      reorder: async (order) => {
        const id = ref.current.threadId();
        if (id != null) await harnessReorderQueued(id, order);
      },
      steerQueued: async (queueId) => {
        const id = ref.current.threadId();
        if (id != null) await harnessSteerQueued(id, queueId);
      },
    }),
    [],
  );

  return { send, onStop, onForceStop, onResume, onProvider, onModel, onReasoning, questions, pending };
}
