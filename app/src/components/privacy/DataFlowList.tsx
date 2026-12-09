import { DATA_FLOWS } from "@/lib/privacy/dataFlows";
import { cn } from "@/lib/utils";

/** `DATA_FLOWS` as a divided list: who, which hosts, what and when. Shared
 *  by onboarding's acknowledgment and Settings → About & Licenses. */
export function DataFlowList({ className }: { className?: string }) {
  return (
    <ul className={cn("divide-y divide-border-subtle", className)}>
      {DATA_FLOWS.map((flow) => (
        <li key={flow.service} className="py-2.5 first:pt-0 last:pb-0">
          <p className="text-[13px] font-medium text-foreground">
            {flow.service}
            <span className="ml-1.5 font-normal text-muted-foreground">· {flow.hosts}</span>
          </p>
          <p className="mt-0.5 text-xs/relaxed text-muted-foreground">
            {flow.what} <span className="text-foreground/80">{flow.when}</span>
          </p>
        </li>
      ))}
    </ul>
  );
}
