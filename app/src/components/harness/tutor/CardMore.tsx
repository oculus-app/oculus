import { useState } from "react";
import { DotsThree } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { TutorQuestion } from "@/lib/harness/tutorCards";
import { useTutorActions, useTutorCards, useTutorThread } from "./context";

/** Whether a finished question's cards draw the overflow: the chat is
 *  tutoring on a surface that sends, and the question can still be
 *  withdrawn (`SideQuestion.withdrawable`). */
export function useCanWithdraw(since: string): boolean {
  const actions = useTutorActions();
  const of = useTutorCards().sides.get(since);
  return !!actions && !actions.chat && !!of?.withdrawable;
}

/**
 * A finished card's overflow, after its ?: where the student says the
 * question itself is wrong. The one item asks first, in place, and Replace it
 * sends the withdrawal to the chat (`TutorActions.withdraw`), which waits
 * behind a running reply. A refusal stays in the menu.
 */
export function CardMore({ question }: { question: TutorQuestion }) {
  const actions = useTutorActions();
  const running = !!useTutorThread()?.running;
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  if (!actions) return null;

  const change = (next: boolean) => {
    setOpen(next);
    if (next) return;
    setAsking(false);
    setRefused(null);
  };
  const replace = async () => {
    setSending(true);
    setRefused(null);
    const why = await actions.withdraw(question.id);
    setSending(false);
    if (why) setRefused(why);
    else change(false);
  };

  return (
    <Popover open={open} onOpenChange={change}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="More"
              data-card-more
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-surface-raised hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/25 data-[state=open]:bg-surface-raised data-[state=open]:text-foreground"
            >
              <DotsThree size={16} weight="bold" />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>More</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" sideOffset={6} collisionPadding={8} className="w-64 p-1">
        {asking ? (
          <div className="flex flex-col gap-2 p-2 text-xs leading-relaxed text-foreground">
            <p>{`Replace this question${running ? " after this reply" : ""}? Its result won't count, and the tutor asks another in the chat.`}</p>
            {refused && <p role="alert" className="text-destructive">{`Could not replace it: ${refused}`}</p>}
            <div className="flex justify-end gap-1.5">
              <Button type="button" variant="outline" size="xs" disabled={sending} onClick={() => change(false)}>
                Keep it
              </Button>
              <Button type="button" size="xs" disabled={sending} onClick={() => void replace()}>
                Replace it
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAsking(true)}
            className="flex w-full cursor-default flex-col gap-0.5 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
          >
            <span className="text-xs text-foreground">This question is wrong…</span>
            <span className="text-[11px] leading-relaxed text-muted-foreground">Have the tutor replace it. Its result won't count.</span>
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
