import { memo } from "react";
import { FilmSlate } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useSkillStore } from "@/stores/chat/skillStore";

const PILLS = [{ label: "Make a video", icon: FilmSlate, skill: "oculus-studio" }];

export const SkillPills = memo(function SkillPills({
  active = [],
  onToggle,
}: {
  /** Skill names currently present as chips in the composer. */
  active?: readonly string[];
  onToggle: (name: string) => void;
}) {
  const names = useSkillStore((s) => s.names);
  return (
    <div className="flex max-w-full overflow-x-auto scrollbar-none">
      <div className="mx-auto flex flex-nowrap items-center gap-2">
        {PILLS.map(({ label, icon: Icon, skill }) => {
          const isActive = active.includes(skill);
          return (
            <Tooltip key={label}>
              <TooltipTrigger asChild>
                <span className="shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-pressed={isActive}
                    disabled={!isActive && !names?.has(skill)}
                    className={cn(
                      "whitespace-nowrap",
                      isActive &&
                        "border-brand/45 bg-brand-muted text-brand hover:bg-brand-muted hover:text-brand dark:border-brand/50 dark:bg-brand-muted dark:hover:bg-brand-muted",
                    )}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onToggle(skill)}
                  >
                    <Icon weight={isActive ? "fill" : "regular"} />
                    {label}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {isActive ? `Remove the ${skill} skill` : `Use the ${skill} skill`}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
});
