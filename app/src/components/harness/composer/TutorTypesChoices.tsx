import { Check } from "@phosphor-icons/react";
import { SUGGESTED, toggleType, TUTOR_TYPES } from "@/lib/harness";
import { cn } from "@/lib/utils";
import type { useTutorTypes } from "./useTutorTypes";

/**
 * The question types a tutoring chat may ask, as the chat settings' page:
 * Suggested, or any of the five (docs/harness.md, "A chat chooses its
 * question types"). The page stays while types are ticked, and a refused
 * change stays above the rows.
 */
export function TutorTypesChoices({ chosen }: { chosen: ReturnType<typeof useTutorTypes> }) {
  const { types } = chosen;
  return (
    <>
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
    </>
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
