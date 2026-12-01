import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { DotsSixVertical, DotsThree, PushPin, X } from "@phosphor-icons/react";
import { InlineMd } from "@/components/markdown/MdComponents";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { capturePress, useFrameDrag } from "@/hooks/gestures/useFrameDrag";
import type { SideQuestion, TutorQuestion } from "@/lib/harness/tutorCards";
import {
  clearOf,
  dragBox,
  HANDLES,
  questionLabel,
  sideChat,
  sideContext,
  sideKey,
  withdrawMessage,
  type Box,
  type Handle,
  type Pane,
} from "@/lib/harness/tutorSide";
import { cn } from "@/lib/utils";
import { NO_SIDE, useSideStore, type SideWin } from "@/stores/chat/sideStore";
import { SideFooter } from "./SideFooter";
import { SideMessages } from "./SideMessages";

const GRIP: Record<Handle, string> = {
  n: "inset-x-3 top-0 h-1.5 cursor-ns-resize",
  s: "inset-x-3 bottom-0 h-1.5 cursor-ns-resize",
  e: "inset-y-3 right-0 w-1.5 cursor-ew-resize",
  w: "inset-y-3 left-0 w-1.5 cursor-ew-resize",
  nw: "left-0 top-0 size-3 cursor-nwse-resize",
  ne: "right-0 top-0 size-3 cursor-nesw-resize",
  sw: "bottom-0 left-0 size-3 cursor-nesw-resize",
  se: "bottom-0 right-0 size-3 cursor-nwse-resize",
};

const HEAD_BUTTON =
  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-surface-raised hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/25";

/** What the windows of one chat share. */
export interface SideSurface {
  threadId: number;
  /** The question waiting for an answer in the main chat. */
  open: TutorQuestion | null;
  /** The chat is tutoring, so a faulty question can be withdrawn. */
  tutoring: boolean;
  running: boolean;
  /** Who answers, named when a reply fails. */
  agent: string;
  /** Send to the main chat; resolves to why it was refused. */
  send: (text: string) => Promise<string | null>;
}

/** One question's side window: floats in the chat pane, dragged by its header
 *  and resized from any edge or corner. */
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
  const store = useSideStore.getState;
  const label = questionLabel(of.question);

  // The box while a drag is on; saved once, at its end.
  const [moving, setMoving] = useState<Box | null>(null);
  const drag = useRef<{ by: Handle | "move"; x: number; y: number; from: Box; to: Box } | null>(null);
  // Where the student left it, held inside the pane; over another is fine,
  // stacked on one is not.
  const box = moving ?? at;
  const grab = (by: Handle | "move") => (e: ReactPointerEvent) => {
    if (capturePress(e)) drag.current = { by, x: e.clientX, y: e.clientY, from: box, to: box };
  };
  useFrameDrag({
    active: () => !!drag.current,
    move: ({ clientX, clientY }) => {
      const d = drag.current!;
      d.to = dragBox(d.from, d.by, clientX - d.x, clientY - d.y, pane);
      setMoving(d.to);
    },
    end: () => {
      const d = drag.current!;
      drag.current = null;
      setMoving(null);
      if (d.to !== d.from) store().place(threadId, win.since, clearOf(d.to, others, pane));
    },
  });

  // Replacing a faulty question is asked first, in the foot (`SideFooter`).
  const [more, setMore] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const replaceable = surface.tutoring && of.withdrawable;

  const close = () => store().close(threadId, win.since);
  const ask = (text: string | null) => void store().ask(chat, sideContext(of, open), text);

  return (
    <div
      role="dialog"
      aria-label={`Side question: ${label}`}
      data-side={win.since}
      data-select-scope
      data-state={win.closing ? "closed" : "open"}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, zIndex: win.z }}
      className="popup-motion pointer-events-auto absolute flex flex-col rounded-xl border border-border bg-popover text-popover-foreground shadow-lg [--popup-origin:bottom_right] will-change-[opacity,scale]"
      onPointerDownCapture={() => store().front(threadId, win.since)}
      onKeyDown={(e) => {
        // A menu of the window's is portalled out: its Escape is its own.
        if (e.key !== "Escape" || !e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <div
        className="flex shrink-0 cursor-grab items-center gap-1.5 border-b border-border-subtle py-1.5 pl-2 pr-1.5 active:cursor-grabbing"
        onPointerDown={(e) => {
          if (!(e.target as Element).closest("button")) grab("move")(e);
        }}
      >
        <DotsSixVertical size={14} className="shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-foreground">Side question</p>
          <p className="truncate text-[11px] text-muted-foreground">
            <InlineMd text={of.question.stem} />
          </p>
        </div>
        {replaceable && (
          <Popover open={more} onOpenChange={setMore}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button type="button" aria-label="More" className={HEAD_BUTTON}>
                    <DotsThree size={16} weight="bold" />
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent>More</TooltipContent>
            </Tooltip>
            <PopoverContent align="end" sideOffset={6} collisionPadding={8} className="w-60 p-1">
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setReplacing(true);
                }}
                className="flex w-full cursor-default flex-col gap-0.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
              >
                <span className="text-xs text-foreground">This question is wrong</span>
                <span className="text-[11px] leading-relaxed text-muted-foreground">Have the tutor replace it. Its result won't count.</span>
              </button>
            </PopoverContent>
          </Popover>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Pin window"
              aria-pressed={win.pinned}
              onClick={() => store().pin(threadId, win.since)}
              className={cn(HEAD_BUTTON, win.pinned && "text-brand hover:text-brand")}
            >
              <PushPin size={15} weight={win.pinned ? "fill" : "regular"} />
            </button>
          </TooltipTrigger>
          <TooltipContent>{win.pinned ? "Unpin" : "Keep open"}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label="Close window" onClick={close} className={HEAD_BUTTON}>
              <X size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent>Close</TooltipContent>
        </Tooltip>
      </div>
      <SideMessages
        chat={state}
        openName={open && questionLabel(open)}
        withdrawn={of.faulty}
        agent={surface.agent}
        onRetry={() => ask(null)}
      />
      <SideFooter
        chat={state}
        threadId={threadId}
        chatKey={sideKey(chat)}
        replacing={replacing && replaceable}
        running={surface.running}
        onSend={(text) => ask(text)}
        onStop={() => void store().stop(chat)}
        onKeep={() => setReplacing(false)}
        onReplace={() => surface.send(withdrawMessage(of.question.id))}
      />
      {HANDLES.map((handle) => (
        <div key={handle} aria-hidden className={cn("absolute", GRIP[handle])} onPointerDown={grab(handle)} />
      ))}
    </div>
  );
}
