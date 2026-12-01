import { ChatCircle, Check, GraduationCap, Target } from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { TUTOR_MODES, type TutorMode } from "@/lib/harness";
import { cn } from "@/lib/utils";
import type { useTutorMode } from "./useTutorMode";

export const TUTOR_ICON: Record<TutorMode, Icon> = {
  chat: ChatCircle,
  learn: GraduationCap,
  practice: Target,
};

/** Chat, Learn or Practice as the chat settings' Mode page: the mode every
 *  next message goes out in. A refused change stays above the rows; the
 *  chosen one is `aria-pressed`, which the page focuses. */
export function TutorModeChoices({ tutor, onPicked }: { tutor: ReturnType<typeof useTutorMode>; onPicked: () => void }) {
  return (
    <>
      {tutor.refused && (
        <div role="alert" className="border-b border-border-subtle px-3 py-2 text-[11px] leading-relaxed text-destructive">
          {tutor.refused}
        </div>
      )}
      <div className="flex flex-col p-1">
        {TUTOR_MODES.map((choice) => {
          const ChoiceIcon = TUTOR_ICON[choice.mode];
          return (
            <button
              key={choice.mode}
              type="button"
              disabled={tutor.busy}
              aria-pressed={choice.mode === tutor.mode}
              onClick={() => tutor.pick(choice.mode, onPicked)}
              className="flex w-full cursor-default items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:opacity-60"
            >
              <ChoiceIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-xs text-foreground">{choice.label}</span>
                <span className="text-[11px] leading-relaxed text-muted-foreground">{choice.line}</span>
              </span>
              <Check className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground", choice.mode === tutor.mode ? "opacity-100" : "opacity-0")} />
            </button>
          );
        })}
      </div>
    </>
  );
}
