import type { ReactNode } from "react";

import type { Provider } from "@/lib/harness";
import type { LastChat } from "@/lib/harness/extras";
import { providerLabel } from "@/lib/harness/registry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ProviderMark } from "@/components/icons/ProviderMark";

/** Column templates shared by each table's header and rows; the first column
 *  takes the slack. */
export const SKILL_COLS = "grid grid-cols-[minmax(0,1fr)_88px_92px] items-center gap-3 px-5";
export const SERVER_COLS = "grid grid-cols-[minmax(0,1fr)_190px_112px_92px] items-center gap-3 px-5";

/** A group's header row: its label, what it holds, and its count. */
export function GroupHeader({ label, note, count }: { label: string; note: string; count: number }) {
  return (
    <div className="flex h-8 items-center gap-2 border-b border-border-subtle bg-surface/50 px-5">
      <span className="shrink-0 text-[11px] font-medium text-foreground">{label}</span>
      <span className="min-w-0 truncate text-[11px] text-muted-foreground">{note}</span>
      <span className="flex-1" />
      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{count}</span>
    </div>
  );
}

/** One mark per agent that loads the row, each named in a tooltip. */
export function AgentMarks({ agents }: { agents: readonly Provider[] }) {
  if (agents.length === 0) return <span className="text-[11px] text-muted-foreground">None</span>;
  return (
    <span className="flex items-center gap-1.5">
      {agents.map((a) => (
        <Tooltip key={a}>
          <TooltipTrigger asChild>
            <span role="img" aria-label={providerLabel(a)} className="inline-flex shrink-0">
              <ProviderMark provider={a} className="size-3.5" />
            </span>
          </TooltipTrigger>
          <TooltipContent>{providerLabel(a)}</TooltipContent>
        </Tooltip>
      ))}
    </span>
  );
}

const LAST_CHAT: Record<LastChat, ReactNode> = {
  connected: (
    <Badge variant="success" className="text-[11px]">
      Connected
    </Badge>
  ),
  "needs-sign-in": (
    <Badge variant="outline" className="text-[11px] text-muted-foreground">
      Needs sign-in
    </Badge>
  ),
  failed: (
    <Badge variant="destructive" className="text-[11px]">
      Failed
    </Badge>
  ),
  off: (
    <Badge variant="secondary" className="text-[11px]">
      Off
    </Badge>
  ),
};

/** What the last chat that reported its servers said about this one. */
export function LastChatBadge({ value }: { value: LastChat | null }) {
  return value ? LAST_CHAT[value] : <span className="text-[11px] text-muted-foreground">Not used yet</span>;
}

/** Why an agent's list may be short (not asked, did not answer), once,
 *  under the rows. */
export function AgentNotes({ notes }: { notes: readonly { provider: Provider; note: string }[] }) {
  if (notes.length === 0) return null;
  return (
    <div className="space-y-1 px-5 py-3 text-xs text-muted-foreground">
      {notes.map(({ provider, note }) => (
        <p key={provider} className="flex items-start gap-1.5">
          <ProviderMark provider={provider} mono className="mt-px size-3 shrink-0" />
          <span className="sr-only">{providerLabel(provider)}: </span>
          <span>{note}</span>
        </p>
      ))}
    </div>
  );
}

/** Inline refresh failure shown above the table while keeping cached rows visible. */
export function RefreshError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-y border-border-subtle bg-destructive/5 px-5 py-2 text-xs text-destructive"
    >
      <span data-selectable className="min-w-0 flex-1">
        Couldn’t refresh: {error}
      </span>
      <Button variant="outline" size="xs" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
