import { useEffect, useState } from "react";
import { Composer } from "@/components/harness/composer/Composer";
import { sideKey, type SideChat, type SideSelection } from "@/lib/harness/tutorSide";
import { draftKey } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";
import { useSideStore } from "@/stores/chat/sideStore";

const NO_LIMITS: never[] = [];

/** What a side question is answered from: the one choice there is, so its
 *  settings show it as a fixed row. */
const SIDE_ANSWERS_FROM = {
  value: "The question only",
  note: "The tutor sees this question and how it was marked. It opens no files and runs nothing.",
};

/**
 * A side window's message box: the subject Overview's ask bar (`Composer`,
 * `compact`), so it names its own model and level in the same settings menu.
 * It starts on the chat's selection; a pick is the window's own from there
 * (`sideStore.selections`), and its turns run on it. In place of a permission
 * mode the menu says what the answers come from, and the box has no `@` files
 * or `/` skills. Words a refused send hands back return to the box.
 */
export function SideAskBar({
  chat,
  busy,
  followUp,
  onAsk,
  onStop,
}: {
  /** The window's chat, which its draft and its selection are kept under. */
  chat: SideChat;
  busy: boolean;
  followUp: boolean;
  onAsk: (text: string) => void;
  onStop: () => void;
}) {
  const key = sideKey(chat);
  const thread = useHarnessStore((s) => s.threads.find((t) => t.id === chat.threadId));
  const subjects = useHarnessStore((s) => s.subjects);
  const picked = useSideStore((s) => s.selections[key]);
  const ofChat: SideSelection = {
    provider: thread?.provider ?? "claude",
    model: thread?.model ?? null,
    effort: thread?.effort ?? null,
  };
  const selection = picked ?? ofChat;
  // Read as it is now: the composer may set the model and its level in one go.
  const pick = (change: Partial<SideSelection>) => {
    const store = useSideStore.getState();
    store.select(chat, { ...(store.selections[key] ?? ofChat), ...change });
  };

  const handedBack = useSideStore((s) => s.chats[key]?.draft ?? "");
  const [restore, setRestore] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => {
    if (!handedBack) return;
    setRestore((r) => ({ text: handedBack, n: (r?.n ?? 0) + 1 }));
    useSideStore.getState().setDraft(chat, "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handedBack, key]);

  return (
    <Composer
      compact
      answersFrom={SIDE_ANSWERS_FROM}
      draftKey={draftKey(null, `side:${key}`)}
      provider={selection.provider}
      model={selection.model}
      reasoning={selection.effort}
      subjects={subjects}
      subjectId={thread?.subject_id ?? null}
      running={busy}
      usage={null}
      rateLimits={NO_LIMITS}
      restore={restore}
      onRestored={() => setRestore(null)}
      onProvider={(provider) => pick({ provider, model: null, effort: null })}
      onModel={(model) => pick({ model })}
      onReasoning={(effort) => pick({ effort })}
      onSend={(text) => onAsk(text)}
      onStop={onStop}
      placeholder={followUp ? "Ask a follow-up" : "Ask about this question"}
    />
  );
}
