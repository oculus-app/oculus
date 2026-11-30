import { Question } from "@phosphor-icons/react";
import { questionLabel, sideChat, sideKey } from "@/lib/harness/tutorSide";
import { cn } from "@/lib/utils";
import { useSideStore } from "@/stores/chat/sideStore";
import { useTutorCards, useTutorSides } from "../context";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Whether a question's cards draw a ?: it has a side window, on a surface
 *  that holds them. */
export function useHasSide(since: string): boolean {
  const sides = useTutorSides();
  return useTutorCards().sides.has(since) && !!sides;
}

/** A finished question card's ?: opens and closes its side window, and counts
 *  what the student has asked there. Draws nothing for a question with no
 *  window, or on a surface that holds none. */
export function AskButton({ since }: { since: string }) {
  const sides = useTutorSides();
  const of = useTutorCards().sides.get(since);
  const asked = useSideStore((s) => {
    if (!sides || !of) return 0;
    return s.chats[sideKey(sideChat(sides.threadId, of))]?.messages.filter((m) => m.role === "student").length ?? 0;
  });
  if (!sides || !of) return null;
  const open = sides.open.has(since);
  const label = questionLabel(of.question);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={asked ? `Ask about ${label}, ${asked} asked` : `Ask about ${label}`}
          aria-expanded={open}
          onClick={() => sides.toggle(of)}
          className={cn(
            "flex h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-full border px-2 text-xs font-semibold tabular-nums outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/25",
            open
              ? "border-brand bg-brand-muted text-brand"
              : asked
                ? "border-brand/40 text-brand hover:bg-brand-muted"
                : "border-border text-muted-foreground hover:bg-surface-raised hover:text-foreground",
          )}
        >
          <Question size={16} />
          {asked > 0 && asked}
        </button>
      </TooltipTrigger>
      <TooltipContent>Ask about this question</TooltipContent>
    </Tooltip>
  );
}
