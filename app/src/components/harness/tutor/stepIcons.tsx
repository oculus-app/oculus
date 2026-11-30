import { CheckCircle, Circle, CircleHalf, MinusCircle, RadioButton, type Icon } from "@phosphor-icons/react";
import type { NodeStatus } from "@/lib/harness";
import { cn } from "@/lib/utils";

const ICONS: Record<NodeStatus, { icon: Icon; weight?: "fill"; colour: string }> = {
  todo: { icon: Circle, colour: "text-muted-foreground" },
  current: { icon: RadioButton, weight: "fill", colour: "text-brand" },
  passed: { icon: CheckCircle, weight: "fill", colour: "text-success" },
  told: { icon: CircleHalf, weight: "fill", colour: "text-warning" },
  skipped: { icon: MinusCircle, colour: "text-muted-foreground" },
};

/** A step's status as a mark, the same on the lesson map and the summary. */
export function StepIcon({ status, size, className }: { status: NodeStatus; size: number; className?: string }) {
  const { icon: Mark, weight, colour } = ICONS[status];
  return <Mark aria-hidden size={size} weight={weight} className={cn("shrink-0", colour, className)} />;
}
