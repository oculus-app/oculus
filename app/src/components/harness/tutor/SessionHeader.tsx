import { GraduationCap, Target } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import type { SessionMode } from "@/lib/harness";

const MODE = { learn: { label: "Learn", Icon: GraduationCap }, practice: { label: "Practice", Icon: Target } };

/**
 * The session's controls under the chat header: a chip naming the mode and the place,
 * which shows the session card, and End session while the session runs. Where
 * the pane has no room for the card (`narrow`) the chip drops the mode's name.
 */
export function SessionHeader({
  mode,
  place,
  narrow,
  ended,
  paused,
  locked,
  onShow,
  onEnd,
}: {
  mode: SessionMode;
  /** `sessionPlace`; empty where the session has not said. */
  place: string;
  narrow: boolean;
  ended: boolean;
  paused: boolean;
  locked: boolean;
  onShow: () => void;
  onEnd: () => void;
}) {
  const { label, Icon } = MODE[mode];
  const named = !narrow || !place;
  const state = paused && "Paused";
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        data-thread-info-toggle
        aria-label={`${[label, place, state].filter(Boolean).join(", ")}: show the session panel`}
        onClick={onShow}
        className="flex h-6 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full bg-brand-muted px-2.5 text-xs font-medium text-brand tabular-nums"
      >
        <Icon size={14} aria-hidden />
        {[named && label, place, state].filter(Boolean).join(" · ")}
      </button>
      {!ended && (
        <Button size="xs" variant="outline" disabled={locked} onClick={onEnd}>
          End session
        </Button>
      )}
    </div>
  );
}
