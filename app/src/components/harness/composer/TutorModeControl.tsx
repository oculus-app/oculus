import { useState } from "react";
import { CaretDown, ChatCircle, Check, GraduationCap, Target } from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TUTOR_LABEL, TUTOR_MODES, type TutorMode } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { focusPickedMode } from "./PermissionModeControl";
import { useTutorMode } from "./useTutorMode";

export const TUTOR_ICON: Record<TutorMode, Icon> = {
  chat: ChatCircle,
  learn: GraduationCap,
  practice: Target,
};

/** Chat, Learn or Practice, by name: the mode every next message goes out
 *  in, so a tutoring chat says so in brand. A refused change stays in the
 *  open menu. */
export function TutorModeControl({ threadId, draftKey }: { threadId: number | null; draftKey: string }) {
  const tutor = useTutorMode(threadId, draftKey);
  const [open, setOpen] = useState(false);
  const { mode } = tutor;
  const ModeIcon = TUTOR_ICON[mode];
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) tutor.clear();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Mode: ${TUTOR_LABEL[mode]}`}
          title={`Mode: ${TUTOR_LABEL[mode]}`}
          className={cn(
            "h-6 shrink-0 gap-1 px-1.5 text-xs font-normal",
            mode === "chat" ? "text-muted-foreground hover:text-foreground" : "text-brand hover:text-brand",
          )}
        >
          <ModeIcon className="size-3.5 shrink-0" aria-hidden />
          {TUTOR_LABEL[mode]}
          <CaretDown className="size-2.5 shrink-0" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={8}
        className="w-72 max-w-[calc(100vw-16px)] p-0"
        onOpenAutoFocus={focusPickedMode}
      >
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
                aria-pressed={choice.mode === mode}
                onClick={() => tutor.pick(choice.mode, () => setOpen(false))}
                className="flex w-full cursor-default items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:opacity-60"
              >
                <ChoiceIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-xs text-foreground">{choice.label}</span>
                  <span className="text-[11px] leading-relaxed text-muted-foreground">{choice.line}</span>
                </span>
                <Check className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground", choice.mode === mode ? "opacity-100" : "opacity-0")} />
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
