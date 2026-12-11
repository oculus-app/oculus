import type { ReactNode } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import { FilterChecklist, type FilterOption } from "@/components/ui/filter/FilterChecklist";
import { FilterPopover } from "@/components/ui/filter/FilterPopover";
import { Skeleton } from "@/components/ui/skeleton";
import { displayCode } from "@/lib/format/format";
import { countBy, type ChipTone } from "@/lib/search/typeFilters";
import { cn } from "@/lib/utils";
import { SubjectDot } from "../SubjectDot";

const TONES: Record<ChipTone, string> = {
  ok: "bg-tag-green-soft text-tag-green-text",
  warn: "bg-tag-amber-soft text-tag-amber-text",
  bad: "bg-tag-rose-soft text-tag-rose-text",
  plain: "bg-surface text-ink-700",
};

/** A status in words, tinted with the app's tag pairs. */
export function Chip({ tone, children }: { tone: ChipTone; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-[18px] items-center rounded-full px-[7px] text-[10.5px] font-medium whitespace-nowrap", TONES[tone])}>
      {children}
    </span>
  );
}

/** The right-hand side of a row: an optional chip, the subject, and a due text. */
export function RowMeta({ chip, code, text }: { chip?: { text: string; tone: ChipTone } | null; code: string; text?: string }) {
  return (
    <span className="inline-flex flex-wrap items-center justify-end @max-[440px]/pane:justify-start gap-x-2 gap-y-0.5">
      {chip && <Chip tone={chip.tone}>{chip.text}</Chip>}
      {code && (
        <span className="inline-flex items-center gap-1.5">
          <SubjectDot code={code} />
          {displayCode(code)}
        </span>
      )}
      {text && <span>{text}</span>}
    </span>
  );
}

/** One centred line, one line under it, and at most one action. Never a toast. */
export function EmptyBlock({ title, hint, action }: { title: string; hint?: string; action?: { label: string; icon?: ReactNode; run: () => void } }) {
  return (
    <div className="px-2.5 pb-2 pt-9 text-center">
      <p className="text-[13px] font-medium text-foreground">{title}</p>
      {hint && <p className="mt-1 text-[12px] text-ink-700">{hint}</p>}
      {action && (
        <button
          type="button"
          onClick={action.run}
          className="mt-3.5 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-3 text-[12px] font-medium text-foreground shadow-[0_0_0_1px_var(--color-border)] transition-colors hover:bg-accent"
        >
          {action.icon}
          {action.label}
        </button>
      )}
    </div>
  );
}

/** A failed list says so and offers Try again; it never reads as no results. */
export function ErrorBlock({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="mx-1 mt-4 flex items-start gap-2.5 rounded-lg bg-tag-rose-soft px-3 py-2.5 text-tag-rose-text">
      <WarningCircle size={16} className="mt-px shrink-0" />
      <div className="min-w-0 flex-1 text-[12px] leading-snug">
        <p className="font-medium">{title}</p>
        <p className="mt-0.5 break-words">{message}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="h-6 shrink-0 cursor-pointer rounded-md px-2 text-[11.5px] font-medium shadow-[0_0_0_1px_currentColor] hover:bg-card/60"
      >
        Try again
      </button>
    </div>
  );
}

/** Bones in a row's shape while a list loads. */
export function SkeletonRows({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-label={label} aria-busy="true" className="mt-1">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="flex min-h-[38px] items-center gap-[11px] px-2.5 py-2">
          <Skeleton className="size-4 rounded-full" />
          <span className="grid flex-1 gap-1.5">
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-2.5 w-4/5" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** The text on a filter pill: its name, the one choice, or how many. */
export function pillLabel(name: string, chosen: ReadonlySet<string>, options: readonly FilterOption[]): string {
  if (chosen.size === 0) return name;
  if (chosen.size > 1) return `${name} (${chosen.size})`;
  const [value] = chosen;
  return `${name}: ${options.find((o) => o.value === value)?.label ?? value}`;
}

/** A filter pill over a checklist, its options counted from the rows. */
export function ChoicePill({
  name,
  noun,
  icon,
  options,
  chosen,
  onChange,
}: {
  name: string;
  noun: string;
  icon: ReactNode;
  options: readonly FilterOption[];
  chosen: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}) {
  return (
    <FilterPopover label={pillLabel(name, chosen, options)} active={chosen.size > 0} icon={icon} triggerClassName="h-7 rounded-full">
      {() => <FilterChecklist options={options} selected={chosen} onChange={onChange} noun={noun} />}
    </FilterPopover>
  );
}

/** One option per subject the rows have, counted. */
export function subjectOptions(codes: readonly string[]): FilterOption[] {
  const counts = countBy(codes, (c) => c);
  return [...counts.keys()]
    .sort((a, b) => displayCode(a).localeCompare(displayCode(b)))
    .map((code) => ({
      value: code,
      label: code ? displayCode(code) : "No subject",
      count: counts.get(code),
      icon: code ? <SubjectDot code={code} /> : undefined,
    }));
}

/** Fixed options, counted from the rows. */
export function countedOptions(
  all: readonly { value: string; label: string }[],
  values: readonly string[],
): FilterOption[] {
  const counts = countBy(values, (v) => v);
  return all.map((o) => ({ ...o, count: counts.get(o.value) ?? 0 }));
}

/** The pills' row, with the count at its end. */
export function Toolbar({ children, count }: { children: ReactNode; count: ReactNode }) {
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 px-1">
      {children}
      <span role="status" className="ml-auto text-[11px] tabular-nums text-ink-700">
        {count}
      </span>
    </div>
  );
}
