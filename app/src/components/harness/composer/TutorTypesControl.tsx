import { useState } from "react";
import { CaretDown, Check, ListChecks } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SUGGESTED, toggleType, TUTOR_TYPES, typesLabel } from "@/lib/harness";
import { cn } from "@/lib/utils";
import { focusPickedMode } from "./PermissionModeControl";
import { useLayoutSize } from "./settings/useLayoutSize";
import { useTutorMode } from "./useTutorMode";
import { useTutorTypes } from "./useTutorTypes";

/** Below this control-row width the button is its icon alone, so the row's
 *  Send stays inside the box. */
const TIGHT_ROW = 660;

/**
 * The question types a tutoring chat may ask, shown in Learn and Practice:
 * Suggested, or any of the five (docs/harness.md, "A chat chooses its
 * question types"). The menu stays open while types are ticked, and a refused
 * change stays in it. The button is brand-tinted while types are chosen.
 */
export function TutorTypesControl({ threadId, draftKey }: { threadId: number | null; draftKey: string }) {
  const { mode } = useTutorMode(threadId, draftKey);
  const chosen = useTutorTypes(threadId, draftKey);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const row = useLayoutSize(anchor?.parentElement ?? null);
  const tight = row != null && row.width < TIGHT_ROW;
  if (mode === "chat") return null;

  const { types } = chosen;
  const label = typesLabel(types);

  return (
    <span ref={setAnchor} className="inline-flex shrink-0">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) chosen.clear();
        }}
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Question types: ${label}`}
                className={cn(
                  "h-6 shrink-0 gap-1 px-1.5 text-xs font-normal",
                  tight && "w-6 px-0",
                  types.length ? "text-brand hover:text-brand" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <ListChecks className="size-3.5 shrink-0" aria-hidden />
                {!tight && (
                  <>
                    <span>{types.length ? label : "Suggested types"}</span>
                    <CaretDown className="size-2.5 shrink-0" aria-hidden />
                  </>
                )}
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{`Question types: ${label}`}</TooltipContent>
        </Tooltip>
        <PopoverContent
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="w-64 max-w-[calc(100vw-16px)] p-0"
          onOpenAutoFocus={focusPickedMode}
        >
          <div className="border-b border-border-subtle px-3 pb-1.5 pt-2.5 text-[11px] font-medium text-muted-foreground">
            Question types
          </div>
          {chosen.refused && (
            <div role="alert" className="border-b border-border-subtle px-3 py-2 text-[11px] leading-relaxed text-destructive">
              {chosen.refused}
            </div>
          )}
          <div className="flex flex-col p-1">
            <Row
              label={SUGGESTED}
              line="Tutor suggests types first"
              on={!types.length}
              busy={chosen.busy}
              onClick={() => types.length && chosen.pick([])}
            />
            <div role="separator" className="mx-2 my-1 h-px bg-border-subtle" />
            {TUTOR_TYPES.map((t) => (
              <Row
                key={t.type}
                label={t.label}
                on={types.includes(t.type)}
                busy={chosen.busy}
                onClick={() => chosen.pick(toggleType(types, t.type))}
              />
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}

function Row({
  label,
  line,
  on,
  busy,
  onClick,
}: {
  label: string;
  line?: string;
  on: boolean;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      // `aria-disabled`, not `disabled`: a save must not take focus off the row.
      aria-disabled={busy}
      aria-pressed={on}
      onClick={() => !busy && onClick()}
      className="flex w-full cursor-default items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent aria-disabled:opacity-60"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-xs text-foreground">{label}</span>
        {line && <span className="text-[11px] leading-relaxed text-muted-foreground">{line}</span>}
      </span>
      <Check className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground", on ? "opacity-100" : "opacity-0")} />
    </button>
  );
}
