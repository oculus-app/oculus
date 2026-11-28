import { useLayoutEffect, useRef } from "react";
import { Flag, Question, Stop, WarningCircle } from "@phosphor-icons/react";
import { CompactMd } from "@/components/markdown/MdComponents";
import type { SideState } from "@/stores/chat/sideStore";
import { TutorRow } from "../context";

const NOTE = "flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground";
const LINK =
  "cursor-pointer rounded-md font-semibold text-brand outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/25";

/** A window's chat: its messages, then what became of the newest one. */
export function SideMessages({
  chat,
  name,
  openName,
  withdrawn,
  agent,
  onRetry,
}: {
  chat: SideState;
  name: string;
  /** The question still open in the main chat. */
  openName: string | null;
  withdrawn: boolean;
  agent: string;
  onRetry: () => void;
}) {
  const { messages, busy, stopped, error } = chat;
  const end = useRef<HTMLDivElement>(null);
  // Follow the chat as it grows, without scrolling anything outside it.
  useLayoutEffect(() => {
    const box = end.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [messages.length, busy, stopped, error, withdrawn]);
  const waiting = !busy && messages[messages.length - 1]?.role === "student";
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain px-3 py-3">
      {!messages.length && !busy && !error && (
        <div className="m-auto flex max-w-64 flex-col items-center gap-1.5 text-center">
          <Question size={22} className="text-muted-foreground" />
          <p className="text-[13px] font-semibold text-foreground">{`Ask about ${name}`}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            This chat sees this question, its answer and Why. It cannot open course files.
            {openName && ` ${openName} is still open, so it won't give that answer.`}
          </p>
        </div>
      )}
      {messages.map((m) =>
        m.role === "student" ? (
          <p
            key={m.id}
            data-selectable
            className="max-w-[85%] shrink-0 self-end whitespace-pre-wrap break-words rounded-xl bg-surface-raised px-3 py-1.5 text-[13px] leading-relaxed text-foreground"
          >
            {m.text}
          </p>
        ) : (
          // A reply's fences are code here: nothing in a window draws a card.
          <TutorRow.Provider key={m.id} value={null}>
            <CompactMd text={m.text} className="shrink-0 text-[13px] leading-relaxed text-foreground" />
          </TutorRow.Provider>
        ),
      )}
      <div role="status" aria-live="polite" className="flex shrink-0 flex-col gap-2 empty:hidden">
        {busy && (
          <p className="text-xs font-medium">
            <span className="text-shimmer">Thinking…</span>
          </p>
        )}
        {!busy && error && (
          <p className={NOTE}>
            <WarningCircle size={13} className="shrink-0 text-destructive" />
            <span data-selectable className="min-w-0 break-words text-destructive">{`${agent} did not answer: ${error}`}</span>
            {waiting && (
              <button type="button" onClick={onRetry} className={LINK}>
                Try again
              </button>
            )}
          </p>
        )}
        {waiting && !error && (
          <p className={NOTE}>
            <Stop size={12} className="shrink-0" />
            {stopped ? "Stopped. No reply was saved." : "No reply was saved."}
            <button type="button" onClick={onRetry} className={LINK}>
              Ask again
            </button>
          </p>
        )}
        {withdrawn && (
          <p className={NOTE}>
            <Flag size={13} className="shrink-0" />
            Withdrawn. The main chat will ask a new question.
          </p>
        )}
      </div>
      <div ref={end} />
    </div>
  );
}
