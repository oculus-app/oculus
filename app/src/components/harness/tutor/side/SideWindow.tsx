import { PushPin, X } from "@phosphor-icons/react";
import { InlineMd } from "@/components/markdown/MdComponents";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FloatingFrame, FRAME_BUTTON } from "@/components/ui/layout/FloatingFrame";
import { providerLabel, type Provider } from "@/lib/harness";
import type { SideQuestion, TutorQuestion } from "@/lib/harness/tutorCards";
import { clearOf, MIN_BOX, questionLabel, sideBounds, sideChat, sideContext, sideKey, type Pane } from "@/lib/harness/tutorSide";
import type { Box } from "@/lib/ui/floatingBox";
import { cn } from "@/lib/utils";
import { NO_SIDE, useSideStore, type SideWin } from "@/stores/chat/sideStore";
import { SideAskBar } from "./SideAskBar";
import { SideMessages } from "./SideMessages";

/** What the windows of one chat share. */
export interface SideSurface {
  threadId: number;
  /** The question waiting for an answer in the main chat. */
  open: TutorQuestion | null;
  /** The chat's agent, which answers until a window picks its own. */
  provider: Provider;
}

/** One question's side window: floats in the chat pane, dragged by its header
 *  and resized from any edge or corner. Its foot is its message box
 *  (`SideAskBar`), whose settings name the model that answers. */
export function SideWindow({
  surface,
  win,
  of,
  pane,
  at,
  others,
}: {
  surface: SideSurface;
  win: SideWin;
  of: SideQuestion;
  pane: Pane;
  /** Its box as drawn (`cascade`), and the other open windows'. */
  at: Box;
  others: readonly Box[];
}) {
  const { threadId, open } = surface;
  const chat = sideChat(threadId, of);
  const state = useSideStore((s) => s.chats[sideKey(chat)] ?? NO_SIDE);
  // Who answers, named when a reply fails: the window's own pick, or the chat's.
  const agent = useSideStore((s) => providerLabel(s.selections[sideKey(chat)]?.provider ?? surface.provider));
  const store = useSideStore.getState;
  const label = questionLabel(of.question);

  const close = () => store().close(threadId, win.since);
  const ask = (text: string | null) => void store().ask(chat, sideContext(of, open), text);

  return (
    <FloatingFrame
      role="dialog"
      aria-label={`Side question: ${label}`}
      data-side={win.since}
      data-state={win.closing ? "closed" : "open"}
      // Where the student left it, held inside the pane; over another is
      // fine, stacked on one is not.
      box={at}
      bounds={sideBounds(pane)}
      min={MIN_BOX}
      onPlace={(to) => store().place(threadId, win.since, clearOf(to, others, pane))}
      style={{ zIndex: win.z }}
      onPointerDownCapture={() => store().front(threadId, win.since)}
      onKeyDown={(e) => {
        // A menu of the window's is portalled out: its Escape is its own.
        if (e.key !== "Escape" || !e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      head={
        <>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-foreground">Side question</p>
            <p className="truncate text-[11px] text-muted-foreground">
              <InlineMd text={of.question.stem} />
            </p>
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Pin window"
                aria-pressed={win.pinned}
                onClick={() => store().pin(threadId, win.since)}
                className={cn(FRAME_BUTTON, win.pinned && "text-brand hover:text-brand")}
              >
                <PushPin size={15} weight={win.pinned ? "fill" : "regular"} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{win.pinned ? "Unpin" : "Keep open"}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" aria-label="Close window" onClick={close} className={FRAME_BUTTON}>
                <X size={14} />
              </button>
            </TooltipTrigger>
            <TooltipContent>Close</TooltipContent>
          </Tooltip>
        </>
      }
    >
      <SideMessages
        chat={state}
        openName={open && questionLabel(open)}
        withdrawn={of.faulty}
        agent={agent}
        onRetry={() => ask(null)}
      />
      <div className="shrink-0 px-2 pb-2">
        <SideAskBar
          chat={chat}
          busy={state.busy}
          followUp={state.messages.length > 0}
          onAsk={(text) => ask(text)}
          onStop={() => void store().stop(chat)}
        />
      </div>
    </FloatingFrame>
  );
}
