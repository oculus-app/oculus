import { useId, useState } from "react";
import { CaretDown, ShieldCheck } from "@phosphor-icons/react";
import { DataFlowList } from "@/components/privacy/DataFlowList";
import { Checkbox } from "@/components/ui/checkbox";
import { Fold } from "@/components/ui/Fold";
import { ACADEMIC_INTEGRITY, DATA_FLOWS, NO_OCULUS_SERVER, TERMS } from "@/lib/privacy/dataFlows";
import { cn } from "@/lib/utils";

/**
 * Welcome's acknowledgment (docs/onboarding.md): where the library's data
 * goes, every service by name with the detail one click away, the
 * academic-integrity rules and the licence terms. Ticking it is what lets
 * setup start.
 */
export function DataFlowConsent({
  checked,
  onCheckedChange,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const boxId = useId();
  const listId = useId();
  return (
    <section
      aria-labelledby={`${boxId}-title`}
      className="rounded-xl border border-border-subtle bg-surface/60 p-4"
    >
      <div className="flex items-start gap-3">
        <ShieldCheck size={20} weight="duotone" className="mt-0.5 shrink-0 text-brand" />
        <div className="min-w-0 flex-1">
          <h2 id={`${boxId}-title`} className="text-[13px] font-semibold text-foreground">
            Your data, and your university's rules
          </h2>
          <p className="mt-1 text-xs/relaxed text-muted-foreground">
            {NO_OCULUS_SERVER} Each is used only when you turn it on:{" "}
            {DATA_FLOWS.map((f) => f.service).join(", ")}.
          </p>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((v) => !v)}
            className="mt-1.5 inline-flex min-h-8 items-center gap-1 rounded-full text-xs font-medium text-brand hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {open ? "Hide what each receives" : "See what each receives"}
            <CaretDown size={12} weight="bold" className={cn("transition-transform", open && "rotate-180")} />
          </button>
          <Fold open={open} className="pt-2">
            <div id={listId} className="max-h-64 overflow-y-auto rounded-lg border border-border-subtle bg-card px-3 py-2.5">
              <DataFlowList />
            </div>
          </Fold>
          <p className="mt-3 text-xs/relaxed text-muted-foreground">{ACADEMIC_INTEGRITY}</p>
          <p className="mt-2 text-xs/relaxed text-muted-foreground">{TERMS}</p>
        </div>
      </div>
      <div className="mt-3 flex items-start gap-2.5 border-t border-border-subtle pt-3">
        <Checkbox
          id={`${boxId}-ack`}
          checked={checked}
          onCheckedChange={(value) => onCheckedChange(value === true)}
          className="mt-0.5"
        />
        <label htmlFor={`${boxId}-ack`} className="text-xs/relaxed text-foreground">
          I understand where my data goes, I accept Oculus's terms, and I'll use it within my
          university's IT and academic-integrity rules.
        </label>
      </div>
    </section>
  );
}
