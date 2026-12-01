import { useState } from "react";
import { Composer } from "@/components/harness/composer/Composer";
import type { Provider } from "@/lib/harness";
import { draftKey } from "@/stores/chat/draftStore";
import { useHarnessStore } from "@/stores/chat/harnessStore";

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
 * It starts on the chat's selection and keeps its own from there. In place of
 * a permission mode the menu says what the answers come from.
 */
export function SideAskBar({
  threadId,
  chatKey,
  busy,
  followUp,
  onAsk,
  onStop,
}: {
  threadId: number;
  /** The window's chat, which its draft is kept under. */
  chatKey: string;
  busy: boolean;
  followUp: boolean;
  onAsk: (text: string) => void;
  onStop: () => void;
}) {
  const thread = useHarnessStore((s) => s.threads.find((t) => t.id === threadId));
  const subjects = useHarnessStore((s) => s.subjects);
  const [selection, setSelection] = useState<{ provider: Provider; model: string | null; effort: string | null }>({
    provider: thread?.provider ?? "claude",
    model: thread?.model ?? null,
    effort: thread?.effort ?? null,
  });
  return (
    <Composer
      compact
      answersFrom={SIDE_ANSWERS_FROM}
      draftKey={draftKey(null, `side:${chatKey}`)}
      provider={selection.provider}
      model={selection.model}
      reasoning={selection.effort}
      subjects={subjects}
      subjectId={thread?.subject_id ?? null}
      running={busy}
      usage={null}
      rateLimits={NO_LIMITS}
      onProvider={(provider) => setSelection({ provider, model: null, effort: null })}
      onModel={(model) => setSelection((s) => ({ ...s, model }))}
      onReasoning={(effort) => setSelection((s) => ({ ...s, effort }))}
      onSend={(text) => onAsk(text)}
      onStop={onStop}
      placeholder={followUp ? "Ask a follow-up" : "Ask about this question"}
    />
  );
}
