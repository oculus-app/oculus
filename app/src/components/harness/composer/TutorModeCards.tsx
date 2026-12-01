import { RadioGroup } from "radix-ui";
import { TUTOR_MODES, type TutorMode } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { TUTOR_ICON } from "./TutorModeChoices";
import { useTutorMode } from "./useTutorMode";

/** A new chat's three modes as cards under its headline: the draft's mode,
 *  the one the settings menu's Mode row shows and sets (`useTutorMode`). They
 *  stack in a narrow pane. */
export function TutorModeCards({ draftKey, className }: { draftKey: string; className?: string }) {
  const { mode, pick } = useTutorMode(null, draftKey);
  return (
    <div className={cn("@container mx-auto w-full max-w-[640px]", className)}>
      <RadioGroup.Root
        aria-label="Mode"
        value={mode}
        onValueChange={(next) => pick(next as TutorMode)}
        className="grid grid-cols-1 gap-2.5 @[30rem]:grid-cols-3"
      >
        {TUTOR_MODES.map((choice) => {
          const ChoiceIcon = TUTOR_ICON[choice.mode];
          return (
            <RadioGroup.Item
              key={choice.mode}
              value={choice.mode}
              data-tutor-mode={choice.mode}
              className="group flex cursor-pointer flex-col gap-1 rounded-xl border border-border bg-card px-3.5 py-3 text-left outline-none transition-colors hover:border-foreground/20 focus-visible:ring-[3px] focus-visible:ring-ring/25 data-[state=checked]:border-brand/60 data-[state=checked]:bg-brand/[0.08]"
            >
              <span className="flex items-center gap-2 font-display text-[13px] font-semibold text-foreground group-data-[state=checked]:text-brand">
                <ChoiceIcon className="size-4 shrink-0" aria-hidden />
                {choice.label}
              </span>
              <span className="text-xs leading-relaxed text-muted-foreground">{choice.line}</span>
            </RadioGroup.Item>
          );
        })}
      </RadioGroup.Root>
    </div>
  );
}
