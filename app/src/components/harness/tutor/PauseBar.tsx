import { Pause, Play } from "@phosphor-icons/react";
import type { TutorPauseFlow } from "@/components/harness/composer/useTutorPause";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { continueMessage } from "@/lib/harness";

/**
 * Above the message box of a running session: Pause to ask, or that the lesson
 * is paused with the way on. The pause comes off here only while no message has
 * gone out under it.
 */
export function PauseBar({ pause }: { pause: TutorPauseFlow }) {
  const { paused, busy } = pause;
  if (!paused) {
    return (
      <Button size="xs" variant="outline" disabled={busy} onClick={pause.toggle}>
        <Pause aria-hidden />
        Pause to ask
      </Button>
    );
  }
  const chip = "bg-brand-muted font-medium text-brand";
  return (
    <>
      {paused === "new" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="xs" variant="ghost" aria-pressed disabled={busy} onClick={pause.toggle} className={chip}>
              <Pause weight="fill" aria-hidden />
              Paused
            </Button>
          </TooltipTrigger>
          <TooltipContent>Cancel pause</TooltipContent>
        </Tooltip>
      ) : (
        <span className={`flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs ${chip}`}>
          <Pause size={14} weight="fill" aria-hidden />
          Paused
        </span>
      )}
      <Button size="xs" disabled={pause.locked} onClick={pause.resume}>
        <Play weight="fill" aria-hidden />
        {continueMessage(pause.mode)}
      </Button>
    </>
  );
}
