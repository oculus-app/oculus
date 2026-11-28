import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Stop } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import type { SideState } from "@/stores/chat/sideStore";

/** The tallest the box grows before it scrolls. */
const TALLEST = 96;

/** A window's message box, the model it calls, and the way to withdraw its
 *  question, which asks first. */
export function SideFooter({
  chat,
  meta,
  withdrawable,
  running,
  onDraft,
  onSend,
  onStop,
  onWithdraw,
}: {
  chat: SideState;
  meta: string;
  withdrawable: boolean;
  /** The main chat is working, so a replacement waits for it. */
  running: boolean;
  onDraft: (draft: string) => void;
  onSend: () => void;
  onStop: () => void;
  /** Resolves to why the main chat refused it, if it did. */
  onWithdraw: () => Promise<string | null>;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const { draft, busy, messages } = chat;
  const blank = !draft.trim();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, TALLEST)}px`;
  }, [draft, confirm]);
  // The confirm stands in for the box and the model line, so at a window's
  // least height the footer still fits.
  const asking = confirm && withdrawable;
  const withdraw = async () => {
    setSending(true);
    setRefused(null);
    const reason = await onWithdraw();
    setSending(false);
    setConfirm(false);
    setRefused(reason);
  };
  return (
    <div className="flex shrink-0 flex-col gap-1.5 px-3 pb-2.5">
      {asking && (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5 text-xs leading-relaxed text-foreground">
          <p>
            {`Withdraw this question? Its result is removed and the main chat asks a new question${running ? " when this reply ends" : ""}.`}
          </p>
          <div className="flex justify-end gap-1.5">
            <Button type="button" variant="outline" size="sm" disabled={sending} onClick={() => setConfirm(false)}>
              Keep it
            </Button>
            <Button type="button" size="sm" disabled={sending} onClick={() => void withdraw()}>
              Withdraw
            </Button>
          </div>
        </div>
      )}
      {!asking && (
        <div className="flex items-end gap-1.5 rounded-xl border border-border bg-background py-1 pl-3 pr-1 focus-within:ring-[3px] focus-within:ring-ring/25">
          <textarea
            ref={box}
            rows={1}
            value={draft}
            aria-label="Side question"
            placeholder={messages.length ? "Ask a follow-up…" : "Ask a side question…"}
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (!blank && !busy) onSend();
            }}
            className="min-h-7 min-w-0 flex-1 resize-none overflow-x-hidden bg-transparent py-1 text-[13px] leading-5 text-foreground outline-none placeholder:text-muted-foreground"
          />
          {busy ? (
            <Button type="button" size="icon-xs" className="size-7" aria-label="Stop" onClick={onStop}>
              <Stop size={12} weight="fill" />
            </Button>
          ) : (
            <Button type="button" size="icon-xs" className="size-7" aria-label="Send" disabled={blank} onClick={onSend}>
              <ArrowUp size={14} weight="bold" />
            </Button>
          )}
        </div>
      )}
      {refused && <p role="alert" className="text-xs text-destructive">{`Could not withdraw: ${refused}`}</p>}
      {!asking && (
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span className="min-w-0 truncate" title={meta}>
            {meta}
          </span>
          {withdrawable && !confirm && (
            <button
              type="button"
              onClick={() => setConfirm(true)}
              className="ml-auto shrink-0 cursor-pointer rounded-md outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/25"
            >
              Question is faulty
            </button>
          )}
        </div>
      )}
    </div>
  );
}
