import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { SideState } from "@/stores/chat/sideStore";
import { SideAskBar } from "./SideAskBar";

/** A window's foot: its message box (`SideAskBar`, whose settings name the
 *  model), or in its place the question asked before a question is replaced
 *  (`replacing`, opened from the header's menu). */
export function SideFooter({
  chat,
  threadId,
  chatKey,
  replacing,
  running,
  onSend,
  onStop,
  onKeep,
  onReplace,
}: {
  chat: SideState;
  threadId: number;
  /** The window's chat, which the bar keeps its draft under. */
  chatKey: string;
  /** The student chose to have the question replaced, and is asked first. */
  replacing: boolean;
  /** The main chat is working, so a replacement waits for it. */
  running: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  onKeep: () => void;
  /** Resolves to why the main chat refused it, if it did. */
  onReplace: () => Promise<string | null>;
}) {
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const { busy, messages } = chat;
  const replace = async () => {
    setSending(true);
    setRefused(null);
    const reason = await onReplace();
    setSending(false);
    onKeep();
    setRefused(reason);
  };
  return (
    <div className="flex shrink-0 flex-col gap-1.5 px-2 pb-2">
      {replacing ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5 text-xs leading-relaxed text-foreground">
          <p>{`Replace this question${running ? " after this reply" : ""}? Its result won't count, and the tutor asks another in the chat.`}</p>
          <div className="flex justify-end gap-1.5">
            <Button type="button" variant="outline" size="sm" disabled={sending} onClick={onKeep}>
              Keep it
            </Button>
            <Button type="button" size="sm" disabled={sending} onClick={() => void replace()}>
              Replace it
            </Button>
          </div>
        </div>
      ) : (
        <SideAskBar
          threadId={threadId}
          chatKey={chatKey}
          busy={busy}
          followUp={messages.length > 0}
          onAsk={onSend}
          onStop={onStop}
        />
      )}
      {refused && <p role="alert" className="text-xs text-destructive">{`Could not replace it: ${refused}`}</p>}
    </div>
  );
}
